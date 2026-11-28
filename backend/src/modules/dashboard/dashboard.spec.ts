import { jest } from '@jest/globals';
import { NotFoundException } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { queryMock } from '../../../test/fixtures/employees.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AttendanceReportService } from '../attendance/attendance-report.service.js';
import type { KpiPeriodsService } from '../kpi/kpi-periods.service.js';
import type { LeaveBalanceService } from '../leave/leave-balance.service.js';
import type { HolidayService } from '../settings/holiday.service.js';
import { buildActionItems, lastDayOfMonth } from './dashboard-rules.js';
import { DashboardService } from './dashboard.service.js';
import { HrDashboardService } from './hr-dashboard.service.js';

const d = (value: string) => new Prisma.Decimal(value);
// Sabtu 28 November 2026 10:00 WIB.
const NOW = new Date('2026-11-28T03:00:00.000Z');
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

/** Semua key (bertingkat) dari objek JSON. */
function deepKeys(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap(deepKeys);
  }
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, child]) => [
      key,
      ...deepKeys(child),
    ]);
  }
  return [];
}

describe('daftar "perlu tindakan"', () => {
  const base = {
    today: '2026-11-28',
    pendingRequests: [],
    kpi: null,
    payroll: {
      period: '2026-11',
      periodId: 'pay-1',
      status: 'PAID' as const,
      periodEnd: '2026-11-30',
    },
    failedPayslips: 0,
  };

  it('urut tenggat terdekat lintas jenis, lalu jenis', () => {
    const items = buildActionItems({
      ...base,
      pendingRequests: [
        {
          id: 'r2',
          employeeName: 'Budi',
          label: 'WFH',
          startDate: '2026-12-03',
        },
        {
          id: 'r1',
          employeeName: 'Citra',
          label: 'Cuti tahunan',
          startDate: '2026-11-27',
        },
      ],
      kpi: {
        periodId: 'kpi-1',
        name: 'Q4 2026',
        deadline: '2026-12-01',
        remaining: 5,
      },
      payroll: { ...base.payroll, status: 'DRAFT' },
      failedPayslips: 2,
    });

    expect(
      items.map((item) => [item.type, item.deadline, item.overdue]),
    ).toEqual([
      ['LEAVE_REQUEST', '2026-11-27', true],
      ['PAYSLIP_PDF_FAILED', '2026-11-28', false],
      ['PAYROLL', '2026-11-30', false],
      ['KPI_REVIEWS', '2026-12-01', false],
      ['LEAVE_REQUEST', '2026-12-03', false],
    ]);
    expect(items[0]).toMatchObject({
      title: 'Tinjau pengajuan Cuti tahunan Citra',
      refId: 'r1',
      link: '/hr/kehadiran',
    });
    expect(items[2].title).toBe('Payroll November 2026 belum difinalkan');
    expect(items[3]).toMatchObject({
      title: '5 penilaian KPI Q4 2026 belum final',
      count: 5,
    });
  });

  it('payroll: belum dibuat / FINAL belum dibayar / PAID tanpa tindakan', () => {
    const titles = (status: 'DRAFT' | 'FINAL' | 'PAID' | null) =>
      buildActionItems({ ...base, payroll: { ...base.payroll, status } }).map(
        (item) => item.title,
      );
    expect(titles(null)).toEqual(['Payroll November 2026 belum dibuat']);
    expect(titles('FINAL')).toEqual([
      'Payroll November 2026 belum ditandai dibayar',
    ]);
    expect(titles('PAID')).toEqual([]);
  });

  it('KPI tanpa sisa penilaian tidak muncul', () => {
    expect(
      buildActionItems({
        ...base,
        kpi: {
          periodId: 'k',
          name: 'Q4',
          deadline: '2026-12-01',
          remaining: 0,
        },
      }),
    ).toEqual([]);
  });

  it('hari terakhir bulan', () => {
    expect(lastDayOfMonth('2026-02')).toBe('2026-02-28');
    expect(lastDayOfMonth('2028-02')).toBe('2028-02-29');
    expect(lastDayOfMonth('2026-12')).toBe('2026-12-31');
  });
});

describe('DashboardService.me (karyawan)', () => {
  function setup() {
    const client = {
      employee: {
        findUnique: queryMock().mockResolvedValue({
          id: 'emp-1',
          nip: 'BRT-2024-0003',
          fullName: 'Raditya Pratama',
          department: { id: 'dept', name: 'Teknologi Informasi' },
          position: { id: 'pos', name: 'Frontend Developer' },
          shift: {
            name: 'Reguler',
            startTime: '08:30',
            endTime: '17:30',
            lateToleranceMin: 15,
          },
        }),
      },
      attendance: {
        findUnique: queryMock().mockResolvedValue({
          status: 'LATE',
          mode: 'WFH',
          clockInAt: new Date('2026-11-28T01:50:00.000Z'),
          clockOutAt: null,
          lateMinutes: 5,
        }),
      },
      leaveRequest: {
        findFirst: queryMock().mockResolvedValue({
          id: 'req-1',
          kind: 'WFH',
          startDate: day('2026-11-28'),
          endDate: day('2026-11-28'),
          destination: null,
        }),
        count: queryMock().mockResolvedValue(1),
      },
      payrollItem: {
        findFirst: queryMock().mockResolvedValue({
          net: d('15307526'),
          slipStatus: 'READY',
          period: {
            id: 'pay-10',
            period: '2026-10',
            status: 'PAID',
            paidAt: NOW,
          },
        }),
      },
      benefit: { count: queryMock().mockResolvedValue(3) },
    };
    const holidays = { isWorkingDay: jest.fn(() => Promise.resolve(false)) };
    const balances = {
      summary: jest.fn<LeaveBalanceService['summary']>().mockResolvedValue({
        year: 2026,
        quota: 12,
        used: 4,
        remaining: 8,
        pendingDays: 0,
      }),
    };
    const service = new DashboardService(
      { client } as unknown as PrismaService,
      holidays as unknown as HolidayService,
      balances as unknown as LeaveBalanceService,
      { now: () => NOW },
    );
    return { service, client, balances };
  }

  it('ringkasan hari ini milik user dari JWT, tanpa field KPI apa pun', async () => {
    const { service, client } = setup();

    const result = await service.me('user-1');

    expect(client.employee.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'user-1' } }),
    );
    expect(result).toEqual({
      today: '2026-11-28',
      isWorkday: false,
      employee: {
        id: 'emp-1',
        nip: 'BRT-2024-0003',
        fullName: 'Raditya Pratama',
        department: { id: 'dept', name: 'Teknologi Informasi' },
        position: { id: 'pos', name: 'Frontend Developer' },
      },
      shift: {
        name: 'Reguler',
        startTime: '08:30',
        endTime: '17:30',
        lateToleranceMin: 15,
      },
      attendanceToday: {
        status: 'LATE',
        mode: 'WFH',
        clockInAt: '2026-11-28T01:50:00.000Z',
        clockOutAt: null,
        lateMinutes: 5,
      },
      remoteWorkToday: {
        requestId: 'req-1',
        kind: 'WFH',
        startDate: '2026-11-28',
        endDate: '2026-11-28',
        destination: null,
      },
      leaveBalance: {
        year: 2026,
        quota: 12,
        used: 4,
        remaining: 8,
        pendingDays: 0,
      },
      pendingRequests: 1,
      latestPayslip: {
        periodId: 'pay-10',
        period: '2026-10',
        status: 'PAID',
        net: '15307526.00',
        paidAt: NOW.toISOString(),
        pdfStatus: 'READY',
      },
      activeBenefits: 3,
    });
    expect(
      deepKeys(result).filter((key) => /kpi|grade|score/i.test(key)),
    ).toEqual([]);
  });

  it('belum absen, tanpa izin, tanpa slip, jenis cuti tahunan belum ada: null', async () => {
    const { service, client, balances } = setup();
    client.attendance.findUnique.mockResolvedValue(null);
    client.leaveRequest.findFirst.mockResolvedValue(null);
    client.payrollItem.findFirst.mockResolvedValue(null);
    balances.summary.mockRejectedValue(new NotFoundException('tidak ada'));

    await expect(service.me('user-1')).resolves.toMatchObject({
      attendanceToday: null,
      remoteWorkToday: null,
      leaveBalance: null,
      latestPayslip: null,
    });
  });

  it('akun tanpa data karyawan: 404', async () => {
    const { service, client } = setup();
    client.employee.findUnique.mockResolvedValue(null);
    await expect(service.me('user-1')).rejects.toThrow(NotFoundException);
  });
});

describe('HrDashboardService: cache Redis 60 detik', () => {
  function setup() {
    const store = new Map<string, string>();
    const redis = {
      get: jest.fn((key: string) => Promise.resolve(store.get(key) ?? null)),
      set: jest.fn((key: string, value: string) => {
        store.set(key, value);
        return Promise.resolve('OK');
      }),
      incr: jest.fn((key: string) => {
        const next = String(Number(store.get(key) ?? '0') + 1);
        store.set(key, next);
        return Promise.resolve(Number(next));
      }),
    };
    const client = {
      employee: { count: queryMock().mockResolvedValue(29) },
      department: { count: queryMock().mockResolvedValue(6) },
      position: { count: queryMock().mockResolvedValue(18) },
      leaveRequest: {
        groupBy: queryMock().mockResolvedValue([
          { kind: 'LEAVE', _count: { _all: 2 } },
          { kind: 'WFH', _count: { _all: 1 } },
        ]),
        findMany: queryMock().mockResolvedValue([]),
      },
      payrollPeriod: {
        findUnique: queryMock().mockResolvedValue({
          id: 'pay-11',
          status: 'DRAFT',
        }),
      },
      payrollItem: {
        groupBy: queryMock().mockResolvedValue([]),
        aggregate: queryMock().mockResolvedValue({
          _count: { _all: 29 },
          _sum: { net: d('254000000.5') },
        }),
      },
      kpiPeriod: { findFirst: queryMock().mockResolvedValue(null) },
    };
    const attendance = {
      summary: jest.fn<AttendanceReportService['summary']>().mockResolvedValue({
        date: '2026-11-28',
        isWorkingDay: false,
        total: 28,
        byStatus: {
          ON_TIME: 0,
          LATE: 0,
          EARLY_LEAVE: 0,
          LEAVE: 0,
          SICK: 0,
          PERMIT: 0,
          ABSENT: 0,
          NOT_YET: 28,
        },
      }),
    };
    const service = new HrDashboardService(
      { client } as unknown as PrismaService,
      redis as unknown as Redis,
      attendance as unknown as AttendanceReportService,
      { progress: jest.fn() } as unknown as KpiPeriodsService,
      { now: () => NOW },
    );
    return { service, client, redis, store };
  }

  it('isi: karyawan, kehadiran, pengajuan, payroll bulan berjalan', async () => {
    const { service } = setup();

    await expect(service.get()).resolves.toMatchObject({
      today: '2026-11-28',
      employees: { active: 29, departments: 6, positions: 18 },
      attendanceToday: { total: 28 },
      pendingRequests: { total: 3, leave: 2, wfh: 1, businessTrip: 0 },
      payroll: {
        period: '2026-11',
        status: 'DRAFT',
        itemCount: 29,
        totalNet: '254000000.50',
      },
      kpi: null,
      actionItems: [{ type: 'PAYROLL', deadline: '2026-11-30' }],
    });
  });

  it('miss -> hitung dan simpan 60 detik; hit -> tanpa query database', async () => {
    const { service, client, redis } = setup();

    await service.get();
    await service.get();

    expect(client.employee.count).toHaveBeenCalledTimes(1);
    expect(redis.set).toHaveBeenCalledWith(
      'hris:dashboard:hr:v0',
      expect.any(String),
      'EX',
      60,
    );
  });

  it('invalidasi menaikkan versi: request berikutnya menghitung ulang', async () => {
    const { service, client } = setup();

    await service.get();
    await service.invalidate();
    await service.get();

    expect(client.employee.count).toHaveBeenCalledTimes(2);
  });

  it('cache rusak: dihitung ulang dan ditimpa, tidak 500', async () => {
    const { service, client, store } = setup();
    store.set('hris:dashboard:hr:v0', '{bukan json');

    await expect(service.get()).resolves.toMatchObject({
      employees: { active: 29 },
    });
    expect(client.employee.count).toHaveBeenCalledTimes(1);
    expect(
      () => JSON.parse(store.get('hris:dashboard:hr:v0') ?? '') as unknown,
    ).not.toThrow();
  });

  it('Redis mati: tetap dihitung langsung', async () => {
    const { service, redis } = setup();
    redis.get.mockRejectedValue(new Error('down'));
    redis.incr.mockRejectedValue(new Error('down'));

    await expect(service.get()).resolves.toMatchObject({
      employees: { active: 29 },
    });
    await expect(service.invalidate()).resolves.toBeUndefined();
  });
});
