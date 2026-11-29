import { PrismaPg } from '@prisma/adapter-pg';
import { verify } from 'argon2';
import {
  DEMO_EMPLOYEE_EMAIL,
  DEMO_HR_EMAIL,
  resetDemoDatabase,
  truncateDemoTables,
} from '../../src/demo/demo-reset.js';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import {
  KpiPeriodStatus,
  KpiReviewStatus,
  LeaveRequestStatus,
  PayrollPeriodStatus,
  SlipStatus,
} from '../../src/generated/prisma/enums.js';

/**
 * Reset data demo di PostgreSQL asli: semua CHECK, EXCLUDE, dan foreign key
 * ikut diuji. Database test dikosongkan lagi setelahnya supaya file
 * integration test lain mulai dari keadaan bersih.
 */
describe('resetDemoDatabase (PostgreSQL)', () => {
  // Sudah divalidasi global-setup.ts (database khusus test).
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.TEST_DATABASE_URL! }),
  });
  const now = new Date('2026-11-29T03:00:00+07:00');
  const demoPassword = 'Demo#Integrasi1';

  afterAll(async () => {
    await truncateDemoTables(prisma);
    await prisma.$disconnect();
  });

  it('mengisi data demo lengkap dan bisa diulang', async () => {
    const first = await resetDemoDatabase(prisma, { now, demoPassword });

    // 30 karyawan (1 sudah keluar), akun demo dengan password dari env.
    expect(await prisma.employee.count()).toBe(30);
    expect(await prisma.employee.count({ where: { deletedAt: null } })).toBe(
      29,
    );
    for (const email of [DEMO_HR_EMAIL, DEMO_EMPLOYEE_EMAIL]) {
      const user = await prisma.user.findUniqueOrThrow({ where: { email } });
      await expect(verify(user.passwordHash, demoPassword)).resolves.toBe(true);
    }

    // Absensi 1 Sep - 28 Nov 2026 untuk 28 karyawan role EMPLOYEE.
    const range = await prisma.attendance.aggregate({
      _min: { date: true },
      _max: { date: true },
      _count: { _all: true },
    });
    expect(range._min.date?.toISOString().slice(0, 10)).toBe('2026-09-01');
    expect(range._count._all).toBeGreaterThan(28 * 55);
    const recaps = await prisma.attendanceMonthlyRecap.groupBy({
      by: ['period'],
      _count: { _all: true },
      orderBy: { period: 'asc' },
    });
    expect(recaps.map((r) => r.period)).toEqual(['2026-09', '2026-10']);

    // Pengajuan di semua status; saldo cuti = hari ANNUAL yang disetujui.
    const statuses = await prisma.leaveRequest.groupBy({
      by: ['status'],
      _count: { _all: true },
    });
    expect(new Set(statuses.map((s) => s.status))).toEqual(
      new Set(Object.values(LeaveRequestStatus)),
    );
    const approvedAnnual = await prisma.leaveRequest.aggregate({
      where: {
        status: LeaveRequestStatus.APPROVED,
        leaveType: { code: 'ANNUAL' },
      },
      _sum: { workingDays: true },
    });
    const used = await prisma.leaveBalance.aggregate({ _sum: { used: true } });
    expect(used._sum.used).toBe(approvedAnnual._sum.workingDays);

    // Payroll: Oktober PAID (slip menunggu PDF), November DRAFT.
    const periods = await prisma.payrollPeriod.findMany({
      orderBy: { period: 'asc' },
      select: {
        period: true,
        status: true,
        _count: { select: { items: true } },
      },
    });
    expect(periods).toEqual([
      {
        period: '2026-10',
        status: PayrollPeriodStatus.PAID,
        _count: { items: 29 },
      },
      {
        period: '2026-11',
        status: PayrollPeriodStatus.DRAFT,
        _count: { items: 29 },
      },
    ]);
    expect(first.payslipItemIds).toHaveLength(29);
    expect(
      await prisma.payrollItem.count({
        where: { slipStatus: SlipStatus.QUEUED },
      }),
    ).toBe(29);

    // KPI Q4 2026 berjalan, sebagian sudah FINAL.
    const kpi = await prisma.kpiPeriod.findFirstOrThrow({
      select: {
        name: true,
        status: true,
        reviews: { select: { status: true } },
      },
    });
    expect(kpi.name).toBe('Q4 2026');
    expect(kpi.status).toBe(KpiPeriodStatus.ACTIVE);
    expect(kpi.reviews).toHaveLength(29);
    expect(kpi.reviews.some((r) => r.status === KpiReviewStatus.FINAL)).toBe(
      true,
    );
    expect(await prisma.kpiScore.count()).toBe(29 * 4);

    expect(await prisma.notification.count()).toBeGreaterThan(0);

    // Reset kedua menghasilkan jumlah yang sama, baris baru.
    const second = await resetDemoDatabase(prisma, { now, demoPassword });
    expect(second.counts).toEqual(first.counts);
    expect(second.payslipItemIds).not.toEqual(first.payslipItemIds);
  }, 120_000);

  it('tabel referensi dari migrasi tidak ikut dikosongkan', async () => {
    await truncateDemoTables(prisma);

    expect(await prisma.user.count()).toBe(0);
    expect(await prisma.leaveType.count()).toBe(3);
    expect(await prisma.payrollConfig.count()).toBeGreaterThan(0);
  });
});
