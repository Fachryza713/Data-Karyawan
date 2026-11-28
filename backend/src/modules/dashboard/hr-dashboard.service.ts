import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { formatMoney, zeroMoney } from '../../common/money/money.js';
import { Clock } from '../../common/time/clock.js';
import {
  toDateOnly,
  toWibDateOnly,
} from '../../common/validation/date-only.js';
import {
  KpiPeriodStatus,
  LeaveRequestKind,
  LeaveRequestStatus,
  SlipStatus,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { REDIS_CLIENT } from '../../redis/redis.constants.js';
import { AttendanceReportService } from '../attendance/attendance-report.service.js';
import { KpiPeriodsService } from '../kpi/kpi-periods.service.js';
import { requestLabel } from '../notifications/notification-content.js';
import { PUBLISHED_PERIOD_STATUSES } from '../payroll/payslip-pdf.rules.js';
import {
  buildActionItems,
  HR_DASHBOARD_CACHE_TTL_SECONDS,
  HR_DASHBOARD_VERSION_KEY,
  hrDashboardDataKey,
  lastDayOfMonth,
  MAX_PENDING_ACTIONS,
} from './dashboard-rules.js';
import type { DashboardHrResponseDto } from './dto/dashboard.dto.js';

/**
 * Beranda HR (/dashboard/hr), pengganti RPC hr_dashboard. Hasilnya di-cache
 * di Redis 60 detik. Invalidasi = menaikkan nomor versi (INCR), jadi
 * perhitungan yang sedang berjalan saat invalidasi menulis ke key versi lama
 * dan tidak pernah menimpa data baru. Tanpa Redis, data dihitung langsung.
 */
@Injectable()
export class HrDashboardService {
  private readonly logger = new Logger(HrDashboardService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly attendance: AttendanceReportService,
    private readonly kpi: KpiPeriodsService,
    private readonly clock: Clock,
  ) {}

  async get(): Promise<DashboardHrResponseDto> {
    const key = await this.cacheKey();
    if (key) {
      const cached = await this.redis.get(key).catch(() => null);
      if (cached) {
        try {
          return JSON.parse(cached) as DashboardHrResponseDto;
        } catch (error) {
          // Isi cache rusak: hitung ulang, lalu ditimpa di bawah.
          this.warn('membaca cache', error);
        }
      }
    }
    const data = await this.compute();
    if (key) {
      await this.redis
        .set(key, JSON.stringify(data), 'EX', HR_DASHBOARD_CACHE_TTL_SECONDS)
        .catch((error: unknown) => this.warn('menyimpan cache', error));
    }
    return data;
  }

  /** Data lama tidak dipakai lagi sejak versi naik (kedaluwarsa sendiri). */
  async invalidate(): Promise<void> {
    try {
      await this.redis.incr(HR_DASHBOARD_VERSION_KEY);
    } catch (error) {
      this.warn('invalidasi cache', error);
    }
  }

  async compute(): Promise<DashboardHrResponseDto> {
    const now = this.clock.now();
    const today = toWibDateOnly(now);
    const period = today.slice(0, 7);
    const db = this.prisma.client;

    const [
      active,
      departments,
      positions,
      attendanceToday,
      pendingGroups,
      pendingTop,
      payrollPeriod,
      failedPayslips,
      activeKpi,
    ] = await Promise.all([
      db.employee.count({ where: { user: { isActive: true } } }),
      db.department.count(),
      db.position.count(),
      this.attendance.summary(today),
      db.leaveRequest.groupBy({
        by: ['kind'],
        where: { status: LeaveRequestStatus.PENDING },
        _count: { _all: true },
      }),
      db.leaveRequest.findMany({
        where: { status: LeaveRequestStatus.PENDING },
        orderBy: [{ startDate: 'asc' }, { createdAt: 'asc' }],
        take: MAX_PENDING_ACTIONS,
        select: {
          id: true,
          kind: true,
          startDate: true,
          leaveType: { select: { name: true } },
          employee: { select: { fullName: true } },
        },
      }),
      db.payrollPeriod.findUnique({
        where: { period },
        select: { id: true, status: true },
      }),
      db.payrollItem.groupBy({
        by: ['periodId'],
        where: {
          slipStatus: SlipStatus.FAILED,
          period: { status: { in: [...PUBLISHED_PERIOD_STATUSES] } },
        },
        _count: { _all: true },
      }),
      db.kpiPeriod.findFirst({
        where: { status: KpiPeriodStatus.ACTIVE },
        select: { id: true },
      }),
    ]);

    const [payrollTotals, kpi] = await Promise.all([
      payrollPeriod
        ? db.payrollItem.aggregate({
            where: { periodId: payrollPeriod.id },
            _count: { _all: true },
            _sum: { net: true },
          })
        : null,
      activeKpi ? this.kpi.progress(activeKpi.id) : null,
    ]);

    const pendingOf = (kind: LeaveRequestKind) =>
      pendingGroups.find((group) => group.kind === kind)?._count._all ?? 0;
    const failedTotal = failedPayslips.reduce(
      (sum, group) => sum + group._count._all,
      0,
    );
    const failedThisPeriod = payrollPeriod
      ? (failedPayslips.find((group) => group.periodId === payrollPeriod.id)
          ?._count._all ?? 0)
      : 0;

    return {
      today,
      isWorkday: attendanceToday.isWorkingDay,
      generatedAt: now.toISOString(),
      employees: { active, departments, positions },
      attendanceToday,
      pendingRequests: {
        total: pendingGroups.reduce((sum, group) => sum + group._count._all, 0),
        leave: pendingOf(LeaveRequestKind.LEAVE),
        wfh: pendingOf(LeaveRequestKind.WFH),
        businessTrip: pendingOf(LeaveRequestKind.BUSINESS_TRIP),
      },
      payroll: {
        period,
        periodId: payrollPeriod?.id ?? null,
        status: payrollPeriod?.status ?? null,
        itemCount: payrollTotals?._count._all ?? 0,
        totalNet: formatMoney(payrollTotals?._sum.net ?? zeroMoney()),
        failedPayslips: failedThisPeriod,
      },
      kpi: kpi && {
        periodId: kpi.periodId,
        name: kpi.name,
        status: kpi.status,
        deadline: kpi.deadline,
        daysToDeadline: kpi.daysToDeadline,
        isOverdue: kpi.isOverdue,
        total: kpi.total,
        finalized: kpi.finalized,
        percentFinalized: kpi.percentFinalized,
        averageScore: kpi.averageScore,
      },
      actionItems: buildActionItems({
        today,
        pendingRequests: pendingTop.map((request) => ({
          id: request.id,
          employeeName: request.employee.fullName,
          label: requestLabel(request.kind, request.leaveType?.name ?? null),
          startDate: toDateOnly(request.startDate),
        })),
        kpi: kpi && {
          periodId: kpi.periodId,
          name: kpi.name,
          deadline: kpi.deadline,
          remaining: kpi.remaining,
        },
        payroll: {
          period,
          periodId: payrollPeriod?.id ?? null,
          status: payrollPeriod?.status ?? null,
          periodEnd: lastDayOfMonth(period),
        },
        failedPayslips: failedTotal,
      }),
    };
  }

  /** Key cache versi sekarang, atau null jika Redis tidak tersedia. */
  private async cacheKey(): Promise<string | null> {
    try {
      const version = await this.redis.get(HR_DASHBOARD_VERSION_KEY);
      return hrDashboardDataKey(version ?? '0');
    } catch (error) {
      this.warn('membaca versi cache', error);
      return null;
    }
  }

  private warn(action: string, error: unknown): void {
    this.logger.warn(
      `Cache dashboard HR: gagal ${action}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
