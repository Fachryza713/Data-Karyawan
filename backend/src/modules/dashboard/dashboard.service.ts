import { Injectable, NotFoundException } from '@nestjs/common';
import { formatMoney } from '../../common/money/money.js';
import { Clock } from '../../common/time/clock.js';
import {
  parseDateOnly,
  toDateOnly,
  toWibDateOnly,
} from '../../common/validation/date-only.js';
import {
  BenefitStatus,
  LeaveRequestKind,
  LeaveRequestStatus,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { EmployeeMessages } from '../employees/employees.constants.js';
import { LeaveBalanceService } from '../leave/leave-balance.service.js';
import { PUBLISHED_PERIOD_STATUSES } from '../payroll/payslip-pdf.rules.js';
import { HolidayService } from '../settings/holiday.service.js';
import type {
  DashboardLeaveBalanceDto,
  DashboardMeResponseDto,
} from './dto/dashboard.dto.js';

const EMPLOYEE_SELECT = {
  id: true,
  nip: true,
  fullName: true,
  department: { select: { id: true, name: true } },
  position: { select: { id: true, name: true } },
  shift: {
    select: {
      name: true,
      startTime: true,
      endTime: true,
      lateToleranceMin: true,
    },
  },
} as const;

/**
 * Beranda karyawan (/dashboard/me): ringkasan hari ini milik akun yang
 * login. Pengganti RPC my_dashboard versi Supabase, TANPA data KPI (hasil
 * KPI hanya untuk HR, PRD 6.5).
 */
@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly holidays: HolidayService,
    private readonly balances: LeaveBalanceService,
    private readonly clock: Clock,
  ) {}

  async me(userId: string): Promise<DashboardMeResponseDto> {
    const employee = await this.prisma.client.employee.findUnique({
      where: { userId },
      select: EMPLOYEE_SELECT,
    });
    if (!employee) {
      throw new NotFoundException(EmployeeMessages.noEmployeeRecord);
    }
    const today = toWibDateOnly(this.clock.now());
    const day = parseDateOnly(today);
    const employeeId = employee.id;

    const [
      isWorkday,
      attendance,
      remote,
      leaveBalance,
      pendingRequests,
      payslip,
      activeBenefits,
    ] = await Promise.all([
      this.holidays.isWorkingDay(today),
      this.prisma.client.attendance.findUnique({
        where: { employeeId_date: { employeeId, date: day } },
        select: {
          status: true,
          mode: true,
          clockInAt: true,
          clockOutAt: true,
          lateMinutes: true,
        },
      }),
      this.prisma.client.leaveRequest.findFirst({
        where: {
          employeeId,
          kind: { in: [LeaveRequestKind.WFH, LeaveRequestKind.BUSINESS_TRIP] },
          status: LeaveRequestStatus.APPROVED,
          startDate: { lte: day },
          endDate: { gte: day },
        },
        select: {
          id: true,
          kind: true,
          startDate: true,
          endDate: true,
          destination: true,
        },
      }),
      this.leaveBalance(employeeId, Number.parseInt(today.slice(0, 4), 10)),
      this.prisma.client.leaveRequest.count({
        where: { employeeId, status: LeaveRequestStatus.PENDING },
      }),
      this.prisma.client.payrollItem.findFirst({
        where: {
          employeeId,
          period: { status: { in: [...PUBLISHED_PERIOD_STATUSES] } },
        },
        orderBy: { period: { period: 'desc' } },
        select: {
          net: true,
          slipStatus: true,
          period: {
            select: { id: true, period: true, status: true, paidAt: true },
          },
        },
      }),
      this.prisma.client.benefit.count({
        where: { employeeId, status: BenefitStatus.ACTIVE },
      }),
    ]);

    return {
      today,
      isWorkday,
      employee: {
        id: employee.id,
        nip: employee.nip,
        fullName: employee.fullName,
        department: employee.department,
        position: employee.position,
      },
      shift: employee.shift,
      attendanceToday: attendance && {
        status: attendance.status,
        mode: attendance.mode,
        clockInAt: attendance.clockInAt?.toISOString() ?? null,
        clockOutAt: attendance.clockOutAt?.toISOString() ?? null,
        lateMinutes: attendance.lateMinutes,
      },
      remoteWorkToday: remote && {
        requestId: remote.id,
        kind: remote.kind,
        startDate: toDateOnly(remote.startDate),
        endDate: toDateOnly(remote.endDate),
        destination: remote.destination,
      },
      leaveBalance,
      pendingRequests,
      latestPayslip: payslip && {
        periodId: payslip.period.id,
        period: payslip.period.period,
        status: payslip.period.status,
        net: formatMoney(payslip.net),
        paidAt: payslip.period.paidAt?.toISOString() ?? null,
        pdfStatus: payslip.slipStatus,
      },
      activeBenefits,
    };
  }

  /** Saldo cuti tahunan; null jika jenis cuti tahunan belum dikonfigurasi. */
  private async leaveBalance(
    employeeId: string,
    year: number,
  ): Promise<DashboardLeaveBalanceDto | null> {
    try {
      return await this.balances.summary(employeeId, year);
    } catch (error) {
      if (error instanceof NotFoundException) {
        return null;
      }
      throw error;
    }
  }
}
