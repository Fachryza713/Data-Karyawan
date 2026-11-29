import { Prisma } from '../generated/prisma/client.js';
import {
  AttendanceMode,
  AttendanceStatus,
  KpiReviewStatus,
  LeaveRequestKind,
  LeaveRequestStatus,
  NotificationType,
  PayrollConfigKey,
} from '../generated/prisma/enums.js';
import {
  evaluateClockIn,
  toWibClock,
} from '../modules/attendance/attendance-rules.js';
import { computeFinalScore, gradeFor } from '../modules/kpi/kpi-rules.js';
import { rangesOverlap } from '../modules/leave/leave-rules.js';
import type { PayrollRates } from '../modules/payroll/payroll-calculator.js';
import {
  countWorkingDays,
  isWeekend,
  listWorkingDays,
} from '../modules/settings/working-days.js';
import {
  annualLeaveUsage,
  buildAttendance,
  buildKpiReviews,
  buildNotifications,
  buildPayrollItems,
  createRandom,
  type DemoContext,
  type DemoEmployee,
  demoPph21,
  demoTimeline,
  type IndicatorSnapshot,
  kpiIndicatorsFor,
  kpiQuarter,
  type PayrollEmployee,
  planLeaveRequests,
  shiftMonth,
  wibAt,
} from './demo-history.js';
import {
  DEPARTMENTS,
  HEAD_OFFICE,
  HOLIDAYS_2026,
  REGULAR_SHIFT,
} from './seed-data.js';

const NOW = new Date('2026-11-29T03:00:00+07:00');
const HR_USER = 'user-hr';

function employee(index: number, overrides: Partial<DemoEmployee> = {}) {
  return {
    id: `emp-${index}`,
    userId: `user-${index}`,
    nip: `BRT-2024-${String(index).padStart(4, '0')}`,
    fullName: `Karyawan ${index}`,
    role: 'EMPLOYEE',
    departmentId: 'dep-it',
    departmentName: 'Teknologi Informasi',
    positionId: `pos-${index % 3}`,
    positionName: 'Backend Developer',
    joinDate: '2022-01-10',
    isDemoEmployee: false,
    ...overrides,
  } satisfies DemoEmployee;
}

const EMPLOYEES: DemoEmployee[] = [
  employee(0, {
    userId: HR_USER,
    role: 'HR',
    departmentName: 'Human Capital',
    positionName: 'HR Manager',
  }),
  employee(1, { isDemoEmployee: true }),
  ...Array.from({ length: 14 }, (_, i) => employee(i + 2)),
  // Baru bergabung di tengah jendela absensi.
  employee(16, { joinDate: '2026-10-15' }),
];

const HOLIDAYS = HOLIDAYS_2026.map((holiday) => holiday.date);

function context(): DemoContext {
  return {
    timeline: demoTimeline('2026-11-29'),
    now: NOW,
    holidays: HOLIDAYS,
    office: {
      lat: Number(HEAD_OFFICE.latitude),
      lng: Number(HEAD_OFFICE.longitude),
      radiusM: HEAD_OFFICE.radiusM,
    },
    shift: REGULAR_SHIFT,
    employees: EMPLOYEES,
    leaveTypeNames: {
      ANNUAL: 'Cuti tahunan',
      SICK: 'Sakit',
      SPECIAL: 'Izin khusus',
    },
    hrUserId: HR_USER,
  };
}

const dateOf = (value: unknown) => (value as Date).toISOString().slice(0, 10);

describe('demoTimeline', () => {
  it('dua bulan penuh + bulan berjalan sampai kemarin', () => {
    expect(demoTimeline('2026-11-29')).toEqual({
      today: '2026-11-29',
      yesterday: '2026-11-28',
      windowStart: '2026-09-01',
      recapPeriods: ['2026-09', '2026-10'],
      paidPeriod: '2026-10',
      draftPeriod: '2026-11',
      futureEnd: '2027-01-13',
    });
  });

  it('melewati pergantian tahun', () => {
    expect(demoTimeline('2027-01-05')).toMatchObject({
      windowStart: '2026-11-01',
      recapPeriods: ['2026-11', '2026-12'],
      paidPeriod: '2026-12',
      draftPeriod: '2027-01',
    });
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
  });

  it('wibAt membuat instant WIB', () => {
    expect(wibAt('2026-11-02', 8 * 3600 + 30 * 60).toISOString()).toBe(
      '2026-11-02T01:30:00.000Z',
    );
  });
});

describe('createRandom', () => {
  it('deterministik per seed dan di rentang 0..1', () => {
    const a = createRandom('hris-demo:2026-11-29');
    const b = createRandom('hris-demo:2026-11-29');
    const c = createRandom('hris-demo:2026-11-30');
    const first = Array.from({ length: 50 }, () => a());
    expect(Array.from({ length: 50 }, () => b())).toEqual(first);
    expect(c()).not.toBe(first[0]);
    expect(first.every((x) => x >= 0 && x < 1)).toBe(true);
  });
});

describe('planLeaveRequests', () => {
  const requests = planLeaveRequests(context(), createRandom('t'));

  it('mencakup semua status, jenis, dan jenis cuti', () => {
    expect(new Set(requests.map((r) => r.status))).toEqual(
      new Set(Object.values(LeaveRequestStatus)),
    );
    expect(new Set(requests.map((r) => r.kind))).toEqual(
      new Set(Object.values(LeaveRequestKind)),
    );
    expect(new Set(requests.map((r) => r.leaveTypeCode))).toEqual(
      new Set(['ANNUAL', 'SICK', 'SPECIAL', null]),
    );
  });

  it('akun demo karyawan punya pengajuan di keempat status', () => {
    const mine = requests.filter((r) => r.employeeId === 'emp-1');
    expect(new Set(mine.map((r) => r.status)).size).toBe(4);
  });

  it('HR tidak mengajukan (presensi dan cuti hanya untuk karyawan)', () => {
    expect(requests.some((r) => r.employeeUserId === HR_USER)).toBe(false);
  });

  it('tidak ada pengajuan sebelum tanggal masuk karyawan', () => {
    const newcomer = requests.filter((r) => r.employeeId === 'emp-16');
    expect(newcomer.length).toBeGreaterThan(0);
    expect(newcomer.every((r) => r.startDate >= '2026-10-15')).toBe(true);
  });

  it('memenuhi aturan dan CHECK constraint pengajuan', () => {
    for (const r of requests) {
      expect(r.workingDays).toBe(
        countWorkingDays(r.startDate, r.endDate, HOLIDAYS),
      );
      expect(r.workingDays).toBeGreaterThan(0);
      expect(r.destination !== null).toBe(
        r.kind === LeaveRequestKind.BUSINESS_TRIP,
      );
      expect(r.leaveTypeCode !== null).toBe(r.kind === LeaveRequestKind.LEAVE);
      const reviewed =
        r.status === LeaveRequestStatus.APPROVED ||
        r.status === LeaveRequestStatus.REJECTED;
      expect(r.reviewedAt !== null).toBe(reviewed);
      if (r.status === LeaveRequestStatus.REJECTED) {
        expect(r.reviewNote).toBeTruthy();
      }
      expect(r.createdAt.getTime()).toBeLessThan(NOW.getTime());
      if (r.reviewedAt) {
        expect(r.reviewedAt.getTime()).toBeGreaterThanOrEqual(
          r.createdAt.getTime(),
        );
        expect(r.reviewedAt.getTime()).toBeLessThan(NOW.getTime());
      }
      // Lampiran wajib untuk sakit > 1 hari; demo tidak punya lampiran.
      if (r.leaveTypeCode === 'SICK') {
        expect(r.workingDays).toBe(1);
      }
      if (r.leaveTypeCode === 'ANNUAL') {
        expect(r.startDate.slice(0, 4)).toBe(r.endDate.slice(0, 4));
      }
    }
  });

  it('PENDING/APPROVED satu karyawan tidak tumpang tindih', () => {
    const active = requests.filter(
      (r) =>
        r.status === LeaveRequestStatus.PENDING ||
        r.status === LeaveRequestStatus.APPROVED,
    );
    for (const a of active) {
      for (const b of active) {
        if (a !== b && a.employeeId === b.employeeId) {
          expect(
            rangesOverlap(
              { start: a.startDate, end: a.endDate },
              { start: b.startDate, end: b.endDate },
            ),
          ).toBe(false);
        }
      }
    }
  });

  it('pemakaian cuti tahunan = hari kerja pengajuan ANNUAL yang disetujui', () => {
    const usage = annualLeaveUsage(requests);
    const expected = requests
      .filter(
        (r) =>
          r.employeeId === 'emp-1' &&
          r.status === LeaveRequestStatus.APPROVED &&
          r.leaveTypeCode === 'ANNUAL',
      )
      .reduce((sum, r) => sum + r.workingDays, 0);
    expect(usage.get('emp-1')?.get(2026)).toBe(expected);
    for (const perYear of usage.values()) {
      for (const used of perYear.values()) {
        expect(used).toBeLessThanOrEqual(12);
      }
    }
  });

  it('deterministik untuk seed yang sama', () => {
    expect(planLeaveRequests(context(), createRandom('t'))).toEqual(requests);
  });
});

describe('buildAttendance', () => {
  const ctx = context();
  const requests = planLeaveRequests(ctx, createRandom('a'));
  const rows = buildAttendance(ctx, requests, createRandom('b'));
  const presence = new Set<string>([
    AttendanceStatus.ON_TIME,
    AttendanceStatus.LATE,
    AttendanceStatus.EARLY_LEAVE,
  ]);

  it('satu baris per karyawan per hari kerja, tanpa HR dan tanpa hari ini', () => {
    const keys = rows.map((row) => `${row.employeeId}|${dateOf(row.date)}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(rows.some((row) => row.employeeId === 'emp-0')).toBe(false);
    for (const row of rows) {
      const date = dateOf(row.date);
      expect(isWeekend(date)).toBe(false);
      expect(HOLIDAYS).not.toContain(date);
      if (presence.has(row.status)) {
        expect(date < ctx.timeline.today).toBe(true);
      }
    }
    expect(rows.some((row) => dateOf(row.date) === ctx.timeline.today)).toBe(
      false,
    );
  });

  it('mencakup seluruh jendela untuk karyawan lama, mulai tanggal masuk untuk karyawan baru', () => {
    const days = listWorkingDays(
      ctx.timeline.windowStart,
      ctx.timeline.yesterday,
      HOLIDAYS,
    );
    const pastOf = (id: string) =>
      rows.filter(
        (row) =>
          row.employeeId === id && dateOf(row.date) <= ctx.timeline.yesterday,
      );
    expect(pastOf('emp-2')).toHaveLength(days.length);
    const newcomer = pastOf('emp-16').map((row) => dateOf(row.date));
    expect(newcomer.every((date) => date >= '2026-10-15')).toBe(true);
    expect(newcomer).toHaveLength(days.filter((d) => d >= '2026-10-15').length);
  });

  it('status konsisten dengan aturan presensi dan CHECK constraint', () => {
    const statuses = new Set(rows.map((row) => row.status));
    for (const status of [
      AttendanceStatus.ON_TIME,
      AttendanceStatus.LATE,
      AttendanceStatus.EARLY_LEAVE,
      AttendanceStatus.LEAVE,
      AttendanceStatus.ABSENT,
    ]) {
      expect(statuses).toContain(status);
    }
    for (const row of rows) {
      if (!row.clockInAt) {
        expect(presence.has(row.status)).toBe(false);
        expect(row.mode ?? null).toBeNull();
        continue;
      }
      expect(presence.has(row.status)).toBe(true);
      const clockIn = evaluateClockIn(
        toWibClock(row.clockInAt as Date).secondsOfDay,
        REGULAR_SHIFT,
      );
      expect(row.lateMinutes).toBe(clockIn.lateMinutes);
      if (row.status === AttendanceStatus.EARLY_LEAVE) {
        expect(row.clockOutAt).toBeDefined();
      } else {
        expect(row.status).toBe(clockIn.status);
      }
      if (row.clockOutAt) {
        expect((row.clockOutAt as Date).getTime()).toBeGreaterThan(
          (row.clockInAt as Date).getTime(),
        );
      }
      if (row.mode === AttendanceMode.OFFICE) {
        expect(row.clockInDistanceM).toBeLessThanOrEqual(HEAD_OFFICE.radiusM);
      }
    }
  });

  it('hari cuti disetujui menjadi baris cuti tanpa jam masuk, WFH/dinas menjadi hadir jarak jauh', () => {
    const byKey = new Map(
      rows.map((row) => [`${row.employeeId}|${dateOf(row.date)}`, row]),
    );
    for (const r of requests) {
      if (r.status !== LeaveRequestStatus.APPROVED) continue;
      for (const date of listWorkingDays(r.startDate, r.endDate, HOLIDAYS)) {
        const row = byKey.get(`${r.employeeId}|${date}`);
        if (r.kind === LeaveRequestKind.LEAVE) {
          expect(row?.clockInAt).toBeUndefined();
          expect(row?.status).toBe(
            r.leaveTypeCode === 'SICK'
              ? AttendanceStatus.SICK
              : r.leaveTypeCode === 'ANNUAL'
                ? AttendanceStatus.LEAVE
                : AttendanceStatus.PERMIT,
          );
        } else if (date <= ctx.timeline.yesterday) {
          expect(row?.mode).toBe(
            r.kind === LeaveRequestKind.WFH
              ? AttendanceMode.WFH
              : AttendanceMode.BUSINESS_TRIP,
          );
        }
      }
    }
  });
});

const RATES: PayrollRates = {
  [PayrollConfigKey.BPJS_KES]: {
    employeeRate: new Prisma.Decimal('0.01'),
    employerRate: new Prisma.Decimal('0.04'),
    wageCap: new Prisma.Decimal('12000000'),
  },
  [PayrollConfigKey.JHT]: {
    employeeRate: new Prisma.Decimal('0.02'),
    employerRate: new Prisma.Decimal('0.037'),
    wageCap: null,
  },
  [PayrollConfigKey.JP]: {
    employeeRate: new Prisma.Decimal('0.01'),
    employerRate: new Prisma.Decimal('0.02'),
    wageCap: new Prisma.Decimal('10547400'),
  },
  [PayrollConfigKey.JKK]: {
    employeeRate: new Prisma.Decimal(0),
    employerRate: new Prisma.Decimal('0.0024'),
    wageCap: null,
  },
  [PayrollConfigKey.JKM]: {
    employeeRate: new Prisma.Decimal(0),
    employerRate: new Prisma.Decimal('0.003'),
    wageCap: null,
  },
};

describe('buildPayrollItems', () => {
  const payrollEmployee = (
    index: number,
    departmentName: string,
    joinDate = '2022-01-10',
  ): PayrollEmployee => ({
    employeeId: `emp-${index}`,
    nip: `BRT-2022-${String(index).padStart(4, '0')}`,
    fullName: `Karyawan ${index}`,
    departmentName,
    positionName: 'Staf',
    joinDate,
    salary: {
      baseSalary: new Prisma.Decimal(8_000_000 + index * 1_000_000),
      fixedAllowance: new Prisma.Decimal(1_000_000),
      bankName: 'BCA',
      bankAccountLast4: '1234',
    },
  });
  const employees = [
    ...Array.from({ length: 10 }, (_, i) =>
      payrollEmployee(i, i % 2 ? 'Sales & Marketing' : 'Operasional'),
    ),
    payrollEmployee(99, 'Operasional', '2026-11-03'),
  ];

  it('periode dibayar: bruto dan take home pay konsisten, ada isian HR', () => {
    const items = buildPayrollItems(
      employees,
      '2026-10',
      RATES,
      true,
      createRandom('p'),
    );
    // Karyawan yang masuk setelah akhir Oktober tidak ikut.
    expect(items).toHaveLength(10);
    for (const item of items) {
      const d = (v: unknown) => v as Prisma.Decimal;
      expect(
        d(item.gross).equals(
          d(item.baseSalary).plus(d(item.fixedAllowance)).plus(d(item.bonus)),
        ),
      ).toBe(true);
      expect(
        d(item.net).equals(
          d(item.gross)
            .minus(d(item.bpjsKes))
            .minus(d(item.bpjsJht))
            .minus(d(item.bpjsJp))
            .minus(d(item.pph21))
            .minus(d(item.otherDeductions)),
        ),
      ).toBe(true);
      expect(d(item.pph21).equals(demoPph21(d(item.gross)))).toBe(true);
      expect(d(item.net).isNegative()).toBe(false);
    }
    expect(items.some((item) => !(item.bonus as Prisma.Decimal).isZero())).toBe(
      true,
    );
  });

  it('periode draft: tanpa isian HR', () => {
    const items = buildPayrollItems(
      employees,
      '2026-11',
      RATES,
      false,
      createRandom('p'),
    );
    expect(items).toHaveLength(11);
    for (const item of items) {
      expect((item.bonus as Prisma.Decimal).isZero()).toBe(true);
      expect((item.pph21 as Prisma.Decimal).isZero()).toBe(true);
      expect((item.otherDeductions as Prisma.Decimal).isZero()).toBe(true);
      expect(item.note).toBeNull();
    }
  });

  it('demoPph21 per lapisan bruto', () => {
    const pph = (gross: number) =>
      demoPph21(new Prisma.Decimal(gross)).toNumber();
    expect(pph(5_400_000)).toBe(0);
    expect(pph(8_000_000)).toBe(160_000);
    expect(pph(12_000_000)).toBe(480_000);
    expect(pph(20_000_000)).toBe(1_400_000);
    expect(pph(30_000_000)).toBe(3_600_000);
  });
});

describe('KPI demo', () => {
  it('indikator setiap departemen berbobot total 100', () => {
    for (const department of DEPARTMENTS) {
      const total = kpiIndicatorsFor(department).reduce(
        (sum, indicator) => sum + Number(indicator.weight),
        0,
      );
      expect(total).toBe(100);
    }
    expect(() => kpiIndicatorsFor('Legal')).toThrow('belum ada');
  });

  it('kpiQuarter: kuartal berjalan dengan tenggat 14 hari setelah akhir', () => {
    expect(kpiQuarter('2026-11-29')).toEqual({
      name: 'Q4 2026',
      startDate: '2026-10-01',
      endDate: '2026-12-31',
      deadline: '2027-01-14',
    });
    expect(kpiQuarter('2026-02-10')).toMatchObject({
      name: 'Q1 2026',
      endDate: '2026-03-31',
    });
  });

  it('review FINAL berisi nilai akhir dan grade dari aturan KPI', () => {
    const indicators: IndicatorSnapshot[] = kpiIndicatorsFor(
      'Teknologi Informasi',
    ).map((indicator, order) => ({ ...indicator, id: `ind-${order}`, order }));
    const byPosition = new Map(
      ['pos-0', 'pos-1', 'pos-2'].map((id) => [id, indicators]),
    );
    const reviews = buildKpiReviews(
      EMPLOYEES,
      byPosition,
      HR_USER,
      new Date('2026-10-03T02:00:00Z'),
      NOW,
      createRandom('k'),
    );

    expect(reviews).toHaveLength(EMPLOYEES.length);
    const statuses = new Set(reviews.map((review) => review.status));
    expect(statuses).toEqual(
      new Set([KpiReviewStatus.FINAL, KpiReviewStatus.DRAFT]),
    );
    for (const review of reviews) {
      expect(review.scores).toHaveLength(indicators.length);
      if (review.status === KpiReviewStatus.FINAL) {
        const finalScore = computeFinalScore(
          review.scores.map((s) => ({ score: s.score!, weight: s.weight })),
        );
        expect(review.finalScore?.equals(finalScore)).toBe(true);
        expect(review.grade).toBe(gradeFor(finalScore));
        expect(review.reviewerId).toBe(HR_USER);
        expect(review.finalizedAt!.getTime()).toBeLessThan(NOW.getTime());
      } else {
        expect(review.finalScore).toBeNull();
        expect(review.reviewerId !== null).toBe(
          review.scores.some((s) => s.score !== null),
        );
      }
    }
    // HR tidak menilai dirinya sendiri.
    const own = reviews.find((review) => review.employeeId === 'emp-0')!;
    expect(own.status).toBe(KpiReviewStatus.DRAFT);
    expect(own.scores.every((s) => s.score === null)).toBe(true);
  });

  it('jabatan tanpa template ditolak', () => {
    expect(() =>
      buildKpiReviews(
        EMPLOYEES,
        new Map(),
        HR_USER,
        NOW,
        NOW,
        createRandom('k'),
      ),
    ).toThrow('Template KPI');
  });
});

describe('buildNotifications', () => {
  const ctx = context();
  const requests = planLeaveRequests(ctx, createRandom('n'));
  const notifications = buildNotifications(
    requests,
    ctx.leaveTypeNames,
    HR_USER,
    'user-1',
    {
      period: '2026-10',
      publishedAt: new Date('2026-10-27T05:00:00Z'),
      employeeUserIds: ['user-1', 'user-2'],
    },
    NOW,
  );

  it('HR menerima satu notifikasi per pengajuan; belum dibaca hanya yang PENDING', () => {
    const toHr = notifications.filter((n) => n.userId === HR_USER);
    expect(toHr).toHaveLength(requests.length);
    expect(
      toHr.every((n) => n.type === NotificationType.LEAVE_REQUEST_SUBMITTED),
    ).toBe(true);
    expect(toHr.filter((n) => n.readAt === null)).toHaveLength(
      requests.filter((r) => r.status === LeaveRequestStatus.PENDING).length,
    );
  });

  it('karyawan menerima hasil tinjauan dan slip terbit; akun demo belum dibaca', () => {
    const reviewed = requests.filter((r) => r.reviewedAt !== null);
    expect(
      notifications.filter(
        (n) => n.type === NotificationType.LEAVE_REQUEST_REVIEWED,
      ),
    ).toHaveLength(reviewed.length);
    const payslips = notifications.filter(
      (n) => n.type === NotificationType.PAYSLIP_READY,
    );
    expect(payslips.map((n) => n.userId)).toEqual(['user-1', 'user-2']);
    expect(payslips[0].readAt).toBeNull();
    expect(payslips[1].readAt).not.toBeNull();
    expect(
      notifications
        .filter((n) => n.userId === 'user-1')
        .every((n) => n.readAt === null),
    ).toBe(true);
  });
});
