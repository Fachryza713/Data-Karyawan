import { normalizeEmail } from '../common/validation/formats.js';
import { toDateOnly, toWibDateOnly } from '../common/validation/date-only.js';
import { Prisma, type PrismaClient } from '../generated/prisma/client.js';
import {
  KpiPeriodStatus,
  LeaveRequestStatus,
  PayrollPeriodStatus,
  SlipStatus,
} from '../generated/prisma/enums.js';
import { upsertMonthlyRecap } from '../modules/attendance/attendance-recap.service.js';
import { LeaveTypeCodes } from '../modules/leave/leave.constants.js';
import {
  periodBounds,
  resolveRates,
} from '../modules/payroll/payroll-rules.js';
import { toConfigSnapshotJson } from '../modules/payroll/payroll-totals.js';
import type { AppTransactionClient } from '../prisma/prisma.service.js';
import { day, seedBaseData } from './base-seed.js';
import {
  annualLeaveUsage,
  buildAttendance,
  buildKpiReviews,
  buildNotifications,
  buildPayrollItems,
  createRandom,
  type DemoContext,
  type DemoEmployee,
  demoTimeline,
  type IndicatorSnapshot,
  kpiIndicatorsFor,
  kpiQuarter,
  type LeaveTypeCode,
  type PayrollEmployee,
  planLeaveRequests,
  randomInt,
  wibAt,
} from './demo-history.js';
import { EMPLOYEES } from './seed-data.js';

/**
 * Tabel yang TIDAK dikosongkan saat reset: riwayat migrasi dan data
 * referensi yang diisi migrasi (jenis cuti, tarif BPJS).
 */
export const DEMO_KEPT_TABLES: readonly string[] = [
  '_prisma_migrations',
  'leave_types',
  'payroll_configs',
];

export const DEMO_HR_EMAIL = EMPLOYEES.find((e) => e.role === 'HR')!.demoEmail!;
export const DEMO_EMPLOYEE_EMAIL = EMPLOYEES.find(
  (e) => e.demoEmail && e.role === 'EMPLOYEE',
)!.demoEmail!;

export type DemoResetOptions = {
  now: Date;
  demoPassword: string;
};

export type DemoResetResult = {
  /** Slip periode PAID yang PDF-nya harus dibuat worker. */
  payslipItemIds: string[];
  counts: Record<string, number>;
};

/** Kosongkan semua tabel aplikasi (kecuali DEMO_KEPT_TABLES). */
export async function truncateDemoTables(prisma: PrismaClient): Promise<void> {
  const rows = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = current_schema()`;
  const tables = rows
    .map((row) => row.tablename)
    .filter((name) => !DEMO_KEPT_TABLES.includes(name))
    .map((name) => `"${name.replaceAll('"', '""')}"`);
  if (tables.length > 0) {
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE ${tables.join(', ')} RESTART IDENTITY CASCADE`,
    );
  }
}

/**
 * Hapus semua data aplikasi lalu isi data demo lengkap relatif terhadap
 * `now`: data dasar (seed), absensi dua bulan + bulan berjalan, pengajuan
 * di semua status, payroll bulan lalu (PAID, slip menunggu PDF) dan bulan
 * ini (DRAFT), KPI kuartal berjalan (ACTIVE), rekap absensi, notifikasi.
 *
 * DESTRUKTIF. Pemanggil wajib memastikan SEED_DEMO=true (DemoRunner).
 * `prisma` harus PrismaClient polos (lihat seedBaseData).
 */
export async function resetDemoDatabase(
  prisma: PrismaClient,
  { now, demoPassword }: DemoResetOptions,
): Promise<DemoResetResult> {
  const today = toWibDateOnly(now);
  const timeline = demoTimeline(today);
  const random = createRandom(`hris-demo:${today}`);

  await truncateDemoTables(prisma);
  await seedBaseData(prisma, { demoPassword, today });

  const [employees, holidays, leaveTypes, office, shift, configs] =
    await Promise.all([
      prisma.employee.findMany({
        where: { deletedAt: null, user: { isActive: true } },
        orderBy: { nip: 'asc' },
        select: {
          id: true,
          userId: true,
          nip: true,
          fullName: true,
          joinDate: true,
          departmentId: true,
          positionId: true,
          user: { select: { role: true, email: true } },
          department: { select: { name: true } },
          position: { select: { name: true } },
          salaries: {
            orderBy: { effectiveFrom: 'desc' },
            take: 1,
            select: {
              baseSalary: true,
              fixedAllowance: true,
              bankName: true,
              bankAccountLast4: true,
            },
          },
        },
      }),
      prisma.holiday.findMany({ select: { date: true } }),
      prisma.leaveType.findMany({
        select: { id: true, code: true, name: true, annualQuota: true },
      }),
      prisma.officeLocation.findFirstOrThrow({
        select: { latitude: true, longitude: true, radiusM: true },
      }),
      prisma.shift.findFirstOrThrow({
        select: { startTime: true, endTime: true, lateToleranceMin: true },
      }),
      prisma.payrollConfig.findMany(),
    ]);

  const hr = employees.find(
    (e) => e.user.email === normalizeEmail(DEMO_HR_EMAIL),
  );
  const demoEmployee = employees.find(
    (e) => e.user.email === normalizeEmail(DEMO_EMPLOYEE_EMAIL),
  );
  if (!hr || !demoEmployee) {
    throw new Error('Akun demo HR/karyawan tidak ditemukan setelah seed');
  }
  const typeByCode = new Map(leaveTypes.map((type) => [type.code, type]));
  const leaveType = (code: LeaveTypeCode) => {
    const type = typeByCode.get(code);
    if (!type) {
      throw new Error(`Jenis cuti ${code} belum ada (jalankan migrasi)`);
    }
    return type;
  };

  const demoEmployees: DemoEmployee[] = employees.map((e) => ({
    id: e.id,
    userId: e.userId,
    nip: e.nip,
    fullName: e.fullName,
    role: e.user.role,
    departmentId: e.departmentId,
    departmentName: e.department.name,
    positionId: e.positionId,
    positionName: e.position.name,
    joinDate: toDateOnly(e.joinDate),
    isDemoEmployee: e.id === demoEmployee.id,
  }));
  const context: DemoContext = {
    timeline,
    now,
    holidays: holidays.map((h) => toDateOnly(h.date)),
    office: {
      lat: office.latitude.toNumber(),
      lng: office.longitude.toNumber(),
      radiusM: office.radiusM,
    },
    shift,
    employees: demoEmployees,
    leaveTypeNames: {
      ANNUAL: leaveType(LeaveTypeCodes.annual).name,
      SICK: leaveType(LeaveTypeCodes.sick).name,
      SPECIAL: leaveType(LeaveTypeCodes.special).name,
    },
    hrUserId: hr.userId,
  };

  const requests = planLeaveRequests(context, random);
  const attendance = buildAttendance(context, requests, random);

  const payrollEmployees: PayrollEmployee[] = employees
    .filter((e) => e.salaries.length > 0)
    .map((e) => ({
      employeeId: e.id,
      nip: e.nip,
      fullName: e.fullName,
      departmentName: e.department.name,
      positionName: e.position.name,
      joinDate: toDateOnly(e.joinDate),
      salary: e.salaries[0],
    }));
  const payroll = [
    { period: timeline.paidPeriod, status: PayrollPeriodStatus.PAID },
    { period: timeline.draftPeriod, status: PayrollPeriodStatus.DRAFT },
  ].map(({ period, status }) => {
    const { rates, rows } = resolveRates(configs, periodBounds(period).start);
    return {
      period,
      status,
      configSnapshot: toConfigSnapshotJson(rows),
      items: buildPayrollItems(
        payrollEmployees,
        period,
        rates,
        status === PayrollPeriodStatus.PAID,
        random,
      ),
    };
  });
  // Bulan lalu: difinalkan tanggal 25, dibayar tanggal 27.
  const paidMonth = timeline.paidPeriod;
  const finalizedAt = wibAt(`${paidMonth}-25`, 14 * 3600);
  const paidAt = wibAt(`${paidMonth}-27`, 10 * 3600);

  const quarter = kpiQuarter(today);
  const activatedAt = new Date(
    Math.min(
      wibAt(quarter.startDate, 2 * 86_400 + 9 * 3600).getTime(),
      now.getTime() - 3_600_000,
    ),
  );

  const notifications = buildNotifications(
    requests,
    context.leaveTypeNames,
    hr.userId,
    demoEmployee.userId,
    {
      period: timeline.paidPeriod,
      publishedAt: new Date(
        paidAt.getTime() + randomInt(random, 1, 3) * 3_600_000,
      ),
      employeeUserIds: employees
        .filter((e) =>
          payroll[0].items.some((item) => item.employeeId === e.id),
        )
        .map((e) => e.userId),
    },
    now,
  );

  const payslipItemIds = await prisma.$transaction(
    async (tx) => {
      await tx.leaveRequest.createMany({
        data: requests.map((request) => ({
          employeeId: request.employeeId,
          kind: request.kind,
          leaveTypeId: request.leaveTypeCode
            ? leaveType(request.leaveTypeCode).id
            : null,
          startDate: day(request.startDate),
          endDate: day(request.endDate),
          workingDays: request.workingDays,
          reason: request.reason,
          destination: request.destination,
          status: request.status,
          reviewedById:
            request.status === LeaveRequestStatus.APPROVED ||
            request.status === LeaveRequestStatus.REJECTED
              ? hr.userId
              : null,
          reviewedAt: request.reviewedAt,
          reviewNote: request.reviewNote,
          createdAt: request.createdAt,
          updatedAt: request.reviewedAt ?? request.createdAt,
        })),
      });

      const annual = leaveType(LeaveTypeCodes.annual);
      for (const [employeeId, perYear] of annualLeaveUsage(requests)) {
        for (const [year, used] of perYear) {
          await tx.leaveBalance.upsert({
            where: { employeeId_year: { employeeId, year } },
            update: { used },
            create: { employeeId, year, quota: annual.annualQuota ?? 0, used },
          });
        }
      }

      await tx.attendance.createMany({ data: attendance });
      for (const period of timeline.recapPeriods) {
        // upsertMonthlyRecap hanya memakai $executeRaw, sama di klien polos.
        await upsertMonthlyRecap(tx as unknown as AppTransactionClient, period);
      }

      const ids: string[] = [];
      for (const run of payroll) {
        const paid = run.status === PayrollPeriodStatus.PAID;
        const period = await tx.payrollPeriod.create({
          data: {
            period: run.period,
            status: run.status,
            finalizedById: paid ? hr.userId : null,
            finalizedAt: paid ? finalizedAt : null,
            paidAt: paid ? paidAt : null,
          },
        });
        await tx.payrollItem.createMany({
          data: run.items.map((item) => ({
            ...item,
            periodId: period.id,
            configSnapshot: run.configSnapshot,
            slipStatus: paid ? SlipStatus.QUEUED : SlipStatus.NONE,
          })),
        });
        if (paid) {
          const items = await tx.payrollItem.findMany({
            where: { periodId: period.id },
            select: { id: true },
          });
          ids.push(...items.map((item) => item.id));
        }
      }

      // KPI: template per jabatan yang dipakai, lalu periode ACTIVE.
      const indicatorsByPosition = new Map<string, IndicatorSnapshot[]>();
      const templateByPosition = new Map<string, string>();
      const positionIds = new Set(demoEmployees.map((e) => e.positionId));
      for (const employee of demoEmployees) {
        if (!positionIds.delete(employee.positionId)) continue;
        const template = await tx.kpiTemplate.create({
          data: {
            positionId: employee.positionId,
            name: `KPI ${employee.positionName}`,
            indicators: {
              create: kpiIndicatorsFor(employee.departmentName).map(
                (indicator, order) => ({
                  ...indicator,
                  weight: new Prisma.Decimal(indicator.weight),
                  order,
                }),
              ),
            },
          },
          select: {
            id: true,
            indicators: { orderBy: { order: 'asc' } },
          },
        });
        templateByPosition.set(employee.positionId, template.id);
        indicatorsByPosition.set(
          employee.positionId,
          template.indicators.map((indicator) => ({
            id: indicator.id,
            name: indicator.name,
            description: indicator.description ?? '',
            weight: indicator.weight.toString(),
            target: indicator.target ?? '',
            order: indicator.order,
          })),
        );
      }
      const kpiPeriod = await tx.kpiPeriod.create({
        data: {
          name: quarter.name,
          startDate: day(quarter.startDate),
          endDate: day(quarter.endDate),
          deadline: day(quarter.deadline),
          status: KpiPeriodStatus.ACTIVE,
          activatedAt,
        },
      });
      const reviewed = demoEmployees.filter(
        (e) => e.joinDate <= quarter.endDate,
      );
      const reviews = buildKpiReviews(
        reviewed,
        indicatorsByPosition,
        hr.userId,
        activatedAt,
        now,
        random,
      );
      for (const review of reviews) {
        const employee = reviewed.find((e) => e.id === review.employeeId)!;
        await tx.kpiReview.create({
          data: {
            periodId: kpiPeriod.id,
            employeeId: review.employeeId,
            reviewerId: review.reviewerId,
            positionId: employee.positionId,
            departmentId: employee.departmentId,
            templateId: templateByPosition.get(employee.positionId),
            finalScore: review.finalScore,
            grade: review.grade,
            note: review.note,
            status: review.status,
            finalizedAt: review.finalizedAt,
            scores: { create: review.scores },
          },
        });
      }

      await tx.notification.createMany({ data: notifications });
      return ids;
    },
    { timeout: 120_000 },
  );

  const [
    users,
    attendanceRows,
    leaveRequests,
    payrollItems,
    kpiReviews,
    notificationRows,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.attendance.count(),
    prisma.leaveRequest.count(),
    prisma.payrollItem.count(),
    prisma.kpiReview.count(),
    prisma.notification.count(),
  ]);
  return {
    payslipItemIds,
    counts: {
      users,
      attendance: attendanceRows,
      leaveRequests,
      payrollItems,
      kpiReviews,
      notifications: notificationRows,
    },
  };
}
