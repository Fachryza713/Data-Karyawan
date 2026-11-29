import { parseDateOnly } from '../common/validation/date-only.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  AttendanceMode,
  AttendanceStatus,
  KpiReviewStatus,
  LeaveRequestKind,
  LeaveRequestStatus,
  type NotificationType,
} from '../generated/prisma/enums.js';
import {
  evaluateClockIn,
  isEarlyLeave,
  type ShiftRule,
  timeToSeconds,
} from '../modules/attendance/attendance-rules.js';
import {
  haversineMeters,
  type LatLng,
} from '../modules/attendance/geo.service.js';
import { computeFinalScore, gradeFor } from '../modules/kpi/kpi-rules.js';
import {
  addDays,
  attendanceStatusFor,
  rangesOverlap,
} from '../modules/leave/leave-rules.js';
import { LeaveTypeCodes } from '../modules/leave/leave.constants.js';
import {
  payslipReadyContent,
  reviewedContent,
  submittedContent,
} from '../modules/notifications/notification-content.js';
import {
  calculatePayslip,
  type PayrollRates,
  roundRupiah,
} from '../modules/payroll/payroll-calculator.js';
import { periodBounds } from '../modules/payroll/payroll-rules.js';
import { toEmployerContributionsJson } from '../modules/payroll/payroll-totals.js';
import {
  countWorkingDays,
  listWorkingDays,
} from '../modules/settings/working-days.js';

/**
 * Riwayat data demo tanpa I/O: absensi, pengajuan cuti/WFH/dinas, slip gaji,
 * penilaian KPI, dan notifikasi. Semua angka dihitung dengan aturan domain
 * yang sama dengan aplikasi (evaluateClockIn, countWorkingDays,
 * calculatePayslip, computeFinalScore), jadi data demo selalu konsisten
 * dengan CHECK constraint dan tampilan aplikasi.
 *
 * Deterministik: hasil hanya bergantung pada input dan seed acak, sehingga
 * reset di hari yang sama menghasilkan data yang sama dan mudah diuji.
 */

type Decimal = Prisma.Decimal;

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
/** WIB = UTC+7, tanpa daylight saving. */
const WIB_OFFSET_MS = 7 * HOUR_MS;

// ---------------------------------------------------------------------------
// Acak deterministik dan waktu
// ---------------------------------------------------------------------------

/** Angka acak 0 <= x < 1. */
export type Random = () => number;

/** PRNG mulberry32 dengan seed dari hash FNV-1a teks. */
export function createRandom(seed: string): Random {
  let hash = 2_166_136_261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16_777_619);
  }
  let state = hash >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Bilangan bulat acak min..max (inklusif). */
export function randomInt(random: Random, min: number, max: number): number {
  return min + Math.floor(random() * (max - min + 1));
}

function pick<T>(random: Random, items: readonly T[]): T {
  return items[Math.floor(random() * items.length)];
}

/** Instant untuk tanggal WIB + detik sejak 00:00 WIB. */
export function wibAt(date: string, secondsOfDay: number): Date {
  return new Date(
    parseDateOnly(date).getTime() - WIB_OFFSET_MS + secondsOfDay * 1000,
  );
}

/** "YYYY-MM" digeser `delta` bulan. */
export function shiftMonth(period: string, delta: number): string {
  const [year, month] = period.split('-').map(Number);
  const index = year * 12 + (month - 1) + delta;
  const shiftedMonth = (index % 12) + 1;
  return `${Math.floor(index / 12)}-${String(shiftedMonth).padStart(2, '0')}`;
}

/**
 * Rentang waktu data demo relatif terhadap hari ini (WIB): absensi dari awal
 * bulan dua bulan lalu sampai kemarin (dua bulan penuh + bulan berjalan),
 * rekap untuk dua bulan penuh itu, slip PAID bulan lalu, DRAFT bulan ini.
 * Hari ini sengaja kosong supaya pengunjung demo bisa absen masuk.
 */
export type DemoTimeline = {
  today: string;
  yesterday: string;
  windowStart: string;
  recapPeriods: readonly [string, string];
  paidPeriod: string;
  draftPeriod: string;
  /** Batas pengajuan ke depan. */
  futureEnd: string;
};

export function demoTimeline(today: string): DemoTimeline {
  const current = today.slice(0, 7);
  const first = shiftMonth(current, -2);
  const previous = shiftMonth(current, -1);
  return {
    today,
    yesterday: addDays(today, -1),
    windowStart: `${first}-01`,
    recapPeriods: [first, previous],
    paidPeriod: previous,
    draftPeriod: current,
    futureEnd: addDays(today, 45),
  };
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

export type DemoEmployee = {
  id: string;
  userId: string;
  nip: string;
  fullName: string;
  role: 'HR' | 'EMPLOYEE';
  departmentId: string;
  departmentName: string;
  positionId: string;
  positionName: string;
  /** "YYYY-MM-DD". */
  joinDate: string;
  /** Akun demo karyawan (karyawan@bluerose.test): data dibuat lengkap. */
  isDemoEmployee: boolean;
};

export type LeaveTypeCode =
  (typeof LeaveTypeCodes)[keyof typeof LeaveTypeCodes];

export type DemoContext = {
  timeline: DemoTimeline;
  now: Date;
  holidays: readonly string[];
  office: LatLng & { radiusM: number };
  shift: ShiftRule;
  /** Karyawan aktif (akun aktif, belum dihapus). */
  employees: readonly DemoEmployee[];
  leaveTypeNames: Record<LeaveTypeCode, string>;
  hrUserId: string;
};

// ---------------------------------------------------------------------------
// Pengajuan cuti, WFH, dan dinas luar
// ---------------------------------------------------------------------------

export type DemoLeaveRequest = {
  employeeId: string;
  employeeUserId: string;
  employeeName: string;
  kind: LeaveRequestKind;
  leaveTypeCode: LeaveTypeCode | null;
  startDate: string;
  endDate: string;
  workingDays: number;
  reason: string;
  destination: string | null;
  status: LeaveRequestStatus;
  createdAt: Date;
  reviewedAt: Date | null;
  reviewNote: string | null;
};

type RequestPlan = {
  kind: LeaveRequestKind;
  code?: LeaveTypeCode;
  status: LeaveRequestStatus;
  when: 'past' | 'future';
  days: number;
  reason: string;
  destination?: string;
  note?: string;
};

const { APPROVED, PENDING, REJECTED, CANCELLED } = LeaveRequestStatus;
const { LEAVE, WFH, BUSINESS_TRIP } = LeaveRequestKind;
const ANNUAL = LeaveTypeCodes.annual;
const SICK = LeaveTypeCodes.sick;
const SPECIAL = LeaveTypeCodes.special;

/** Kota tujuan dinas luar beserta koordinat pusat kota. */
export const TRIP_DESTINATIONS: Readonly<Record<string, LatLng>> = {
  Bandung: { lat: -6.917464, lng: 107.619125 },
  Surabaya: { lat: -7.257472, lng: 112.75209 },
  Semarang: { lat: -6.966667, lng: 110.416664 },
  Yogyakarta: { lat: -7.795579, lng: 110.369492 },
  Medan: { lat: 3.595196, lng: 98.672226 },
};

/** Skenario per karyawan (berputar), supaya semua jenis dan status muncul. */
const SCENARIOS: readonly (readonly RequestPlan[])[] = [
  [
    {
      kind: LEAVE,
      code: ANNUAL,
      status: APPROVED,
      when: 'past',
      days: 3,
      reason: 'Liburan keluarga ke Yogyakarta',
    },
  ],
  [
    {
      kind: LEAVE,
      code: SICK,
      status: APPROVED,
      when: 'past',
      days: 1,
      reason: 'Demam dan flu, istirahat di rumah',
    },
  ],
  [
    {
      kind: WFH,
      status: APPROVED,
      when: 'past',
      days: 1,
      reason: 'Menunggu teknisi perbaikan listrik di rumah',
    },
    {
      kind: WFH,
      status: PENDING,
      when: 'future',
      days: 1,
      reason: 'Fokus menyelesaikan laporan tanpa meeting',
    },
  ],
  [
    {
      kind: BUSINESS_TRIP,
      status: APPROVED,
      when: 'past',
      days: 2,
      reason: 'Kunjungan klien dan presentasi proposal',
      destination: 'Bandung',
    },
  ],
  [
    {
      kind: LEAVE,
      code: ANNUAL,
      status: REJECTED,
      when: 'future',
      days: 2,
      reason: 'Acara keluarga di luar kota',
      note: 'Bertepatan dengan tenggat rilis tim, mohon ajukan tanggal lain.',
    },
    {
      kind: LEAVE,
      code: ANNUAL,
      status: PENDING,
      when: 'future',
      days: 2,
      reason: 'Acara keluarga di luar kota (tanggal pengganti)',
    },
  ],
  [
    {
      kind: LEAVE,
      code: SPECIAL,
      status: CANCELLED,
      when: 'past',
      days: 1,
      reason: 'Mengurus dokumen kependudukan',
    },
    {
      kind: LEAVE,
      code: ANNUAL,
      status: APPROVED,
      when: 'future',
      days: 2,
      reason: 'Cuti akhir tahun',
    },
  ],
  [
    {
      kind: LEAVE,
      code: SPECIAL,
      status: APPROVED,
      when: 'past',
      days: 1,
      reason: 'Menghadiri wisuda adik',
    },
    {
      kind: BUSINESS_TRIP,
      status: PENDING,
      when: 'future',
      days: 3,
      reason: 'Pendampingan implementasi sistem di cabang',
      destination: 'Surabaya',
    },
  ],
];

/** Akun demo karyawan: semua status terlihat di portal karyawan. */
const DEMO_EMPLOYEE_PLANS: readonly RequestPlan[] = [
  {
    kind: LEAVE,
    code: ANNUAL,
    status: APPROVED,
    when: 'past',
    days: 2,
    reason: 'Pulang kampung menghadiri pernikahan sepupu',
  },
  {
    kind: WFH,
    status: APPROVED,
    when: 'past',
    days: 1,
    reason: 'Anak sakit, perlu menemani di rumah',
  },
  {
    kind: WFH,
    status: REJECTED,
    when: 'past',
    days: 1,
    reason: 'Ingin bekerja dari rumah',
    note: 'Ada sprint review dengan klien di kantor hari itu.',
  },
  {
    kind: LEAVE,
    code: SPECIAL,
    status: CANCELLED,
    when: 'past',
    days: 1,
    reason: 'Mengurus perpanjangan SIM',
  },
  {
    kind: LEAVE,
    code: ANNUAL,
    status: PENDING,
    when: 'future',
    days: 3,
    reason: 'Liburan akhir tahun bersama keluarga',
  },
  {
    kind: WFH,
    status: APPROVED,
    when: 'future',
    days: 1,
    reason: 'Renovasi rumah, tukang datang pagi',
  },
];

/** Pengajuan tambahan supaya kotak masuk HR berisi beberapa PENDING. */
const EXTRA_PENDING: RequestPlan = {
  kind: LEAVE,
  code: ANNUAL,
  status: PENDING,
  when: 'future',
  days: 1,
  reason: 'Keperluan keluarga',
};

type Range = { start: string; end: string };

/**
 * Rentang `length` hari kerja berturut-turut dari `days` yang tidak
 * bertabrakan dengan `busy` (rentang kalender inklusif), mulai dari indeks
 * `from` lalu memutar. Cuti tahunan harus di satu tahun kalender.
 */
function pickSlot(
  days: readonly string[],
  length: number,
  busy: readonly Range[],
  from: number,
  singleYear: boolean,
): Range | null {
  const count = days.length - length + 1;
  for (let step = 0; step < count; step++) {
    const i = (from + step) % count;
    const range = { start: days[i], end: days[i + length - 1] };
    if (singleYear && range.start.slice(0, 4) !== range.end.slice(0, 4)) {
      continue;
    }
    if (!busy.some((taken) => rangesOverlap(taken, range))) {
      return range;
    }
  }
  return null;
}

/**
 * Pengajuan semua karyawan role EMPLOYEE. PENDING/APPROVED satu karyawan
 * tidak pernah tumpang tindih (sama dengan EXCLUDE constraint); status
 * REJECTED/CANCELLED juga diberi tanggal sendiri supaya mudah dibaca.
 */
export function planLeaveRequests(
  context: DemoContext,
  random: Random,
): DemoLeaveRequest[] {
  const { timeline, holidays, now } = context;
  const pastDays = listWorkingDays(
    timeline.windowStart,
    timeline.yesterday,
    holidays,
  );
  const futureDays = listWorkingDays(
    addDays(timeline.today, 1),
    timeline.futureEnd,
    holidays,
  );
  const nowMs = now.getTime();
  const clamp = (date: Date) =>
    new Date(Math.min(date.getTime(), nowMs - 10 * MINUTE_MS));

  const requests: DemoLeaveRequest[] = [];
  const employees = context.employees.filter((e) => e.role === 'EMPLOYEE');
  employees.forEach((employee, index) => {
    const plans = employee.isDemoEmployee
      ? DEMO_EMPLOYEE_PLANS
      : [
          ...SCENARIOS[index % SCENARIOS.length],
          ...(index % 4 === 1 ? [EXTRA_PENDING] : []),
        ];
    const taken: Range[] = [];
    for (const plan of plans) {
      // Tidak ada pengajuan sebelum tanggal masuk karyawan.
      const days = (plan.when === 'past' ? pastDays : futureDays).filter(
        (date) => date >= employee.joinDate,
      );
      // Pengajuan ke depan dimulai paling cepat 3 hari kerja dari sekarang.
      const earliest = plan.when === 'future' ? 2 : 0;
      const span = days.length - plan.days - earliest;
      if (span < 0) continue;
      const slot = pickSlot(
        days,
        plan.days,
        taken,
        earliest + randomInt(random, 0, span),
        plan.code === ANNUAL,
      );
      if (!slot) continue;
      taken.push(slot);

      let createdAt: Date;
      let reviewedAt: Date | null = null;
      if (plan.status === PENDING) {
        createdAt = new Date(nowMs - randomInt(random, 2, 72) * HOUR_MS);
      } else if (plan.when === 'past' && plan.code === SICK) {
        // Sakit diajukan pagi hari itu juga.
        createdAt = wibAt(slot.start, 7 * 3600 + randomInt(random, 0, 50) * 60);
        reviewedAt = wibAt(
          slot.start,
          10 * 3600 + randomInt(random, 0, 120) * 60,
        );
      } else if (plan.when === 'past') {
        createdAt = wibAt(
          addDays(slot.start, -randomInt(random, 3, 8)),
          9 * 3600 + randomInt(random, 0, 420) * 60,
        );
        reviewedAt = new Date(
          createdAt.getTime() + randomInt(random, 2, 20) * HOUR_MS,
        );
      } else {
        createdAt = new Date(nowMs - randomInt(random, 30, 120) * HOUR_MS);
        reviewedAt = new Date(
          createdAt.getTime() + randomInt(random, 1, 20) * HOUR_MS,
        );
      }
      createdAt = clamp(createdAt);
      const reviewed = plan.status === APPROVED || plan.status === REJECTED;

      requests.push({
        employeeId: employee.id,
        employeeUserId: employee.userId,
        employeeName: employee.fullName,
        kind: plan.kind,
        leaveTypeCode: plan.code ?? null,
        startDate: slot.start,
        endDate: slot.end,
        workingDays: countWorkingDays(slot.start, slot.end, holidays),
        reason: plan.reason,
        destination: plan.destination ?? null,
        status: plan.status,
        createdAt,
        reviewedAt:
          reviewed && reviewedAt
            ? new Date(
                Math.max(clamp(reviewedAt).getTime(), createdAt.getTime()),
              )
            : null,
        reviewNote: reviewed ? (plan.note ?? null) : null,
      });
    }
  });
  return requests;
}

/** Hari cuti tahunan disetujui per karyawan per tahun (LeaveBalance.used). */
export function annualLeaveUsage(
  requests: readonly DemoLeaveRequest[],
): Map<string, Map<number, number>> {
  const usage = new Map<string, Map<number, number>>();
  for (const request of requests) {
    if (request.status !== APPROVED || request.leaveTypeCode !== ANNUAL) {
      continue;
    }
    const year = Number(request.startDate.slice(0, 4));
    const perYear = usage.get(request.employeeId) ?? new Map<number, number>();
    perYear.set(year, (perYear.get(year) ?? 0) + request.workingDays);
    usage.set(request.employeeId, perYear);
  }
  return usage;
}

// ---------------------------------------------------------------------------
// Absensi
// ---------------------------------------------------------------------------

/** Titik `meters` meter dari `origin` ke arah `bearing` (radian), 6 desimal. */
export function offsetPoint(
  origin: LatLng,
  meters: number,
  bearing: number,
): LatLng {
  const dLat = (meters * Math.cos(bearing)) / 111_320;
  const dLng =
    (meters * Math.sin(bearing)) /
    (111_320 * Math.cos((origin.lat * Math.PI) / 180));
  return {
    lat: Number((origin.lat + dLat).toFixed(6)),
    lng: Number((origin.lng + dLng).toFixed(6)),
  };
}

type RemoteDay = { mode: AttendanceMode; destination: string | null };

/** Tanggal per karyawan dari pengajuan APPROVED dengan jenis tertentu. */
function approvedDays<T>(
  requests: readonly DemoLeaveRequest[],
  holidays: readonly string[],
  select: (request: DemoLeaveRequest) => T | null,
): Map<string, Map<string, T>> {
  const result = new Map<string, Map<string, T>>();
  for (const request of requests) {
    if (request.status !== APPROVED) continue;
    const value = select(request);
    if (value === null) continue;
    const perEmployee = result.get(request.employeeId) ?? new Map<string, T>();
    for (const date of listWorkingDays(
      request.startDate,
      request.endDate,
      holidays,
    )) {
      perEmployee.set(date, value);
    }
    result.set(request.employeeId, perEmployee);
  }
  return result;
}

const toDecimal = (value: number, places: number) =>
  new Prisma.Decimal(value.toFixed(places));

/**
 * Satu baris per karyawan role EMPLOYEE per hari kerja dari awal jendela
 * sampai kemarin, ditambah hari cuti disetujui di depan (aplikasi menulis
 * baris cuti saat pengajuan disetujui). Hadir di kantor selalu di dalam
 * radius; WFH/dinas di lokasi rumah/kota tujuan.
 */
export function buildAttendance(
  context: DemoContext,
  requests: readonly DemoLeaveRequest[],
  random: Random,
): Prisma.AttendanceCreateManyInput[] {
  const { timeline, holidays, shift, office } = context;
  const leaveDays = approvedDays(requests, holidays, (request) =>
    request.kind === LEAVE && request.leaveTypeCode
      ? attendanceStatusFor(request.leaveTypeCode)
      : null,
  );
  const remoteDays = approvedDays<RemoteDay>(requests, holidays, (request) =>
    request.kind === WFH
      ? { mode: AttendanceMode.WFH, destination: null }
      : request.kind === BUSINESS_TRIP
        ? {
            mode: AttendanceMode.BUSINESS_TRIP,
            destination: request.destination,
          }
        : null,
  );
  const pastDays = listWorkingDays(
    timeline.windowStart,
    timeline.yesterday,
    holidays,
  );
  const start = timeToSeconds(shift.startTime);
  const end = timeToSeconds(shift.endTime);

  const rows: Prisma.AttendanceCreateManyInput[] = [];
  for (const employee of context.employees) {
    if (employee.role !== 'EMPLOYEE') continue;
    const leaves =
      leaveDays.get(employee.id) ?? new Map<string, AttendanceStatus>();
    const remote = remoteDays.get(employee.id) ?? new Map<string, RemoteDay>();
    // Kebiasaan per karyawan: sebagian lebih sering terlambat.
    const lateChance = employee.isDemoEmployee ? 0.06 : 0.03 + random() * 0.12;
    const home = offsetPoint(
      office,
      randomInt(random, 3_000, 18_000),
      random() * 2 * Math.PI,
    );

    for (const date of pastDays) {
      if (date < employee.joinDate) continue;
      const leaveStatus = leaves.get(date);
      if (leaveStatus) {
        rows.push({
          employeeId: employee.id,
          date: parseDateOnly(date),
          status: leaveStatus,
        });
        continue;
      }
      const remoteDay = remote.get(date);
      if (!remoteDay && !employee.isDemoEmployee && random() < 0.025) {
        // Tidak absen sama sekali: job 23:59 WIB menandai ALPA.
        rows.push({
          employeeId: employee.id,
          date: parseDateOnly(date),
          status: AttendanceStatus.ABSENT,
        });
        continue;
      }

      const late = random() < lateChance;
      const clockInSeconds = late
        ? start + shift.lateToleranceMin * 60 + randomInt(random, 60, 35 * 60)
        : start - randomInt(random, 0, 40 * 60) + randomInt(random, 0, 15 * 60);
      const clockIn = evaluateClockIn(clockInSeconds, shift);

      const roll = random();
      const clockOutSeconds =
        roll < 0.02
          ? null // lupa absen pulang
          : roll < 0.05
            ? end - randomInt(random, 10 * 60, 120 * 60)
            : end + randomInt(random, 0, 75 * 60);

      const base: LatLng = remoteDay
        ? remoteDay.mode === AttendanceMode.WFH
          ? home
          : (TRIP_DESTINATIONS[remoteDay.destination ?? ''] ?? home)
        : office;
      const maxOffset = remoteDay ? 300 : 70;
      const point = (offset: number) =>
        offsetPoint(base, offset, random() * 2 * Math.PI);
      const inPoint = point(randomInt(random, 2, maxOffset));
      const outPoint = point(randomInt(random, 2, maxOffset));
      const distance = (p: LatLng) => Math.round(haversineMeters(office, p));

      const earlyLeave =
        clockOutSeconds !== null && isEarlyLeave(clockOutSeconds, shift);
      rows.push({
        employeeId: employee.id,
        date: parseDateOnly(date),
        clockInAt: wibAt(date, clockInSeconds),
        clockInLat: toDecimal(inPoint.lat, 6),
        clockInLng: toDecimal(inPoint.lng, 6),
        clockInDistanceM: distance(inPoint),
        clockInAccuracyM: toDecimal(4 + random() * 26, 1),
        ...(clockOutSeconds === null
          ? {}
          : {
              clockOutAt: wibAt(date, clockOutSeconds),
              clockOutLat: toDecimal(outPoint.lat, 6),
              clockOutLng: toDecimal(outPoint.lng, 6),
              clockOutDistanceM: distance(outPoint),
              clockOutAccuracyM: toDecimal(4 + random() * 26, 1),
            }),
        mode: remoteDay?.mode ?? AttendanceMode.OFFICE,
        status: earlyLeave ? AttendanceStatus.EARLY_LEAVE : clockIn.status,
        lateMinutes: clockIn.lateMinutes,
      });
    }

    // Cuti disetujui yang belum lewat: baris status cuti sudah ada.
    for (const [date, status] of leaves) {
      if (date > timeline.yesterday) {
        rows.push({
          employeeId: employee.id,
          date: parseDateOnly(date),
          status,
        });
      }
    }
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Payroll
// ---------------------------------------------------------------------------

export type PayrollEmployee = {
  employeeId: string;
  nip: string;
  fullName: string;
  departmentName: string;
  positionName: string;
  joinDate: string;
  salary: {
    baseSalary: Decimal;
    fixedAllowance: Decimal;
    bankName: string;
    bankAccountLast4: string;
  };
};

/**
 * PPh 21 contoh untuk demo (diinput manual oleh HR di aplikasi, PRD 6.4):
 * tarif efektif sederhana per lapisan bruto bulanan. Bukan perhitungan
 * pajak resmi.
 */
export function demoPph21(gross: Decimal): Decimal {
  const rate = gross.lessThanOrEqualTo(5_400_000)
    ? '0'
    : gross.lessThanOrEqualTo(10_000_000)
      ? '0.02'
      : gross.lessThanOrEqualTo(15_000_000)
        ? '0.04'
        : gross.lessThanOrEqualTo(25_000_000)
          ? '0.07'
          : '0.12';
  return roundRupiah(gross.times(rate));
}

export type PayrollItemDraft = Omit<
  Prisma.PayrollItemCreateManyInput,
  'periodId' | 'configSnapshot'
>;

/**
 * Slip satu periode untuk karyawan yang sudah bergabung sebelum akhir
 * bulan. `withManualInput`: isian HR (bonus tim sales, PPh 21, iuran
 * koperasi) seperti periode yang sudah dibayar; tanpa itu = draft baru
 * dijalankan.
 */
export function buildPayrollItems(
  employees: readonly PayrollEmployee[],
  period: string,
  rates: PayrollRates,
  withManualInput: boolean,
  random: Random,
): PayrollItemDraft[] {
  const { end } = periodBounds(period);
  return employees
    .filter((employee) => employee.joinDate <= end)
    .map((employee) => {
      const zero = new Prisma.Decimal(0);
      let bonus = zero;
      let otherDeductions = zero;
      let note: string | null = null;
      if (withManualInput) {
        if (employee.departmentName === 'Sales & Marketing' && random() < 0.6) {
          bonus = new Prisma.Decimal(randomInt(random, 20, 50) * 50_000);
          note = 'Bonus pencapaian target penjualan';
        }
        if (random() < 0.15) {
          otherDeductions = new Prisma.Decimal(150_000);
          note = note ? `${note}; iuran koperasi` : 'Iuran koperasi';
        }
      }
      const gross = employee.salary.baseSalary
        .plus(employee.salary.fixedAllowance)
        .plus(bonus);
      const pph21 = withManualInput ? demoPph21(gross) : zero;
      const amounts = calculatePayslip(
        employee.salary,
        { bonus, pph21, otherDeductions },
        rates,
      );
      return {
        employeeId: employee.employeeId,
        employeeName: employee.fullName,
        nip: employee.nip,
        departmentName: employee.departmentName,
        positionName: employee.positionName,
        bankName: employee.salary.bankName,
        bankAccountLast4: employee.salary.bankAccountLast4,
        baseSalary: amounts.baseSalary,
        fixedAllowance: amounts.fixedAllowance,
        bonus: amounts.bonus,
        gross: amounts.gross,
        bpjsKes: amounts.bpjsKes,
        bpjsJht: amounts.bpjsJht,
        bpjsJp: amounts.bpjsJp,
        pph21: amounts.pph21,
        otherDeductions: amounts.otherDeductions,
        net: amounts.net,
        employerContributions: toEmployerContributionsJson(
          amounts.employerContributions,
        ),
        note,
      };
    });
}

// ---------------------------------------------------------------------------
// KPI
// ---------------------------------------------------------------------------

export type DemoIndicator = {
  name: string;
  description: string;
  weight: string;
  target: string;
};

const KPI_INDICATORS: Readonly<Record<string, readonly DemoIndicator[]>> = {
  'Teknologi Informasi': [
    {
      name: 'Penyelesaian tugas sprint',
      description: 'Story point selesai dibanding komitmen sprint',
      weight: '35',
      target: '>= 90% komitmen',
    },
    {
      name: 'Kualitas hasil kerja',
      description: 'Bug yang lolos ke produksi per bulan',
      weight: '25',
      target: '<= 2 bug/bulan',
    },
    {
      name: 'Ketepatan waktu',
      description: 'Tiket/rilis selesai sesuai tenggat',
      weight: '20',
      target: '>= 95% tepat waktu',
    },
    {
      name: 'Kolaborasi dan dokumentasi',
      description: 'Code review, dokumentasi, dan bantuan ke tim',
      weight: '20',
      target: 'Dinilai atasan',
    },
  ],
  'Human Capital': [
    {
      name: 'Pemenuhan rekrutmen',
      description: 'Posisi terisi sesuai SLA',
      weight: '30',
      target: '<= 45 hari per posisi',
    },
    {
      name: 'Ketepatan administrasi karyawan',
      description: 'Data, kontrak, dan cuti diproses tanpa kesalahan',
      weight: '30',
      target: '>= 98% akurat',
    },
    {
      name: 'Program pengembangan',
      description: 'Pelatihan yang terlaksana sesuai rencana',
      weight: '20',
      target: '>= 90% rencana',
    },
    {
      name: 'Kepuasan karyawan',
      description: 'Skor survei layanan HR',
      weight: '20',
      target: '>= 4,2 dari 5',
    },
  ],
  'Keuangan & Akuntansi': [
    {
      name: 'Ketepatan tutup buku',
      description: 'Laporan bulanan selesai tepat waktu',
      weight: '35',
      target: 'H+5 setiap bulan',
    },
    {
      name: 'Akurasi laporan',
      description: 'Koreksi setelah laporan terbit',
      weight: '30',
      target: '0 koreksi material',
    },
    {
      name: 'Kepatuhan pajak',
      description: 'Pelaporan dan setoran tepat waktu',
      weight: '20',
      target: '100% tepat waktu',
    },
    {
      name: 'Efisiensi proses',
      description: 'Inisiatif perbaikan proses keuangan',
      weight: '15',
      target: '1 inisiatif/kuartal',
    },
  ],
  'Sales & Marketing': [
    {
      name: 'Pencapaian target penjualan',
      description: 'Nilai kontrak dibanding target kuartal',
      weight: '40',
      target: '>= 100% target',
    },
    {
      name: 'Prospek baru',
      description: 'Lead berkualitas yang masuk pipeline',
      weight: '25',
      target: '>= 30 lead/kuartal',
    },
    {
      name: 'Retensi klien',
      description: 'Klien yang memperpanjang kontrak',
      weight: '20',
      target: '>= 85%',
    },
    {
      name: 'Kualitas laporan pipeline',
      description: 'CRM diperbarui setiap minggu',
      weight: '15',
      target: '100% mingguan',
    },
  ],
  Operasional: [
    {
      name: 'Ketepatan layanan operasional',
      description: 'Permintaan internal selesai sesuai SLA',
      weight: '35',
      target: '>= 95% sesuai SLA',
    },
    {
      name: 'Akurasi stok dan aset',
      description: 'Selisih hasil stock opname',
      weight: '25',
      target: '<= 1%',
    },
    {
      name: 'Efisiensi biaya',
      description: 'Realisasi biaya dibanding anggaran',
      weight: '20',
      target: '<= 100% anggaran',
    },
    {
      name: 'Kepatuhan prosedur',
      description: 'Temuan audit internal',
      weight: '20',
      target: '0 temuan mayor',
    },
  ],
  'Produk & Desain': [
    {
      name: 'Rilis fitur sesuai roadmap',
      description: 'Fitur kuartal yang rilis tepat waktu',
      weight: '35',
      target: '>= 85% roadmap',
    },
    {
      name: 'Kualitas produk',
      description: 'Bug kritis dan hasil uji kegunaan',
      weight: '25',
      target: '0 bug kritis',
    },
    {
      name: 'Kepuasan pengguna',
      description: 'Skor kepuasan dari survei pengguna',
      weight: '20',
      target: '>= 4 dari 5',
    },
    {
      name: 'Kolaborasi lintas tim',
      description: 'Umpan balik tim engineering dan bisnis',
      weight: '20',
      target: 'Dinilai atasan',
    },
  ],
};

/** Indikator template KPI untuk departemen (total bobot 100). */
export function kpiIndicatorsFor(
  departmentName: string,
): readonly DemoIndicator[] {
  const indicators = KPI_INDICATORS[departmentName];
  if (!indicators) {
    throw new Error(`Indikator KPI demo untuk ${departmentName} belum ada`);
  }
  return indicators;
}

/** Periode KPI kuartal berjalan, contoh "Q4 2026" 1 Okt - 31 Des. */
export function kpiQuarter(today: string): {
  name: string;
  startDate: string;
  endDate: string;
  deadline: string;
} {
  const year = Number(today.slice(0, 4));
  const quarter = Math.floor((Number(today.slice(5, 7)) - 1) / 3) + 1;
  const firstMonth = `${year}-${String((quarter - 1) * 3 + 1).padStart(2, '0')}`;
  const endDate = periodBounds(shiftMonth(firstMonth, 2)).end;
  return {
    name: `Q${quarter} ${year}`,
    startDate: `${firstMonth}-01`,
    endDate,
    deadline: addDays(endDate, 14),
  };
}

export type IndicatorSnapshot = DemoIndicator & { id: string; order: number };

export type DemoKpiReview = {
  employeeId: string;
  status: KpiReviewStatus;
  reviewerId: string | null;
  finalScore: Decimal | null;
  grade: ReturnType<typeof gradeFor> | null;
  finalizedAt: Date | null;
  note: string | null;
  scores: {
    indicatorId: string;
    name: string;
    description: string;
    weight: Decimal;
    target: string;
    order: number;
    score: Decimal | null;
  }[];
};

/**
 * Penilaian periode berjalan: sekitar sepertiga sudah FINAL, seperempat
 * DRAFT sebagian terisi, sisanya belum dinilai. Akun HR tidak menilai
 * dirinya sendiri (penilaiannya dibiarkan kosong).
 */
export function buildKpiReviews(
  employees: readonly DemoEmployee[],
  indicatorsByPosition: ReadonlyMap<string, readonly IndicatorSnapshot[]>,
  hrUserId: string,
  activatedAt: Date,
  now: Date,
  random: Random,
): DemoKpiReview[] {
  return employees.map((employee) => {
    const indicators = indicatorsByPosition.get(employee.positionId);
    if (!indicators) {
      throw new Error(
        `Template KPI untuk jabatan ${employee.positionName} belum ada`,
      );
    }
    const roll = employee.userId === hrUserId ? 1 : random();
    const scored = roll < 0.35 ? indicators.length : roll < 0.6 ? 2 : 0;
    const scores = indicators.map((indicator, index) => ({
      indicatorId: indicator.id,
      name: indicator.name,
      description: indicator.description,
      weight: new Prisma.Decimal(indicator.weight),
      target: indicator.target,
      order: indicator.order,
      score:
        index < scored
          ? new Prisma.Decimal(randomInt(random, 120, 196) / 2)
          : null,
    }));
    if (scored === indicators.length) {
      const finalScore = computeFinalScore(
        scores.map((s) => ({ score: s.score!, weight: s.weight })),
      );
      const span = Math.max(now.getTime() - activatedAt.getTime(), HOUR_MS);
      return {
        employeeId: employee.id,
        status: KpiReviewStatus.FINAL,
        reviewerId: hrUserId,
        finalScore,
        grade: gradeFor(finalScore),
        finalizedAt: new Date(
          Math.min(
            activatedAt.getTime() + Math.floor(random() * span),
            now.getTime() - 10 * MINUTE_MS,
          ),
        ),
        note: pick(random, [
          'Target kuartal tercapai dengan baik.',
          'Konsisten, perlu meningkatkan dokumentasi.',
          null,
        ]),
        scores,
      };
    }
    return {
      employeeId: employee.id,
      status: KpiReviewStatus.DRAFT,
      reviewerId: scored > 0 ? hrUserId : null,
      finalScore: null,
      grade: null,
      finalizedAt: null,
      note: null,
      scores,
    };
  });
}

// ---------------------------------------------------------------------------
// Notifikasi
// ---------------------------------------------------------------------------

export type DemoNotification = {
  userId: string;
  type: NotificationType;
  title: string;
  body: string | null;
  link: string;
  readAt: Date | null;
  createdAt: Date;
};

/**
 * Notifikasi yang seharusnya sudah dibuat listener event: pengajuan baru
 * ke HR, hasil tinjauan ke karyawan, dan slip terbit periode PAID. Yang
 * lebih dari dua hari lalu dianggap sudah dibaca, kecuali milik akun demo.
 */
export function buildNotifications(
  requests: readonly DemoLeaveRequest[],
  leaveTypeNames: Record<LeaveTypeCode, string>,
  hrUserId: string,
  demoEmployeeUserId: string,
  payslips: {
    period: string;
    publishedAt: Date;
    employeeUserIds: readonly string[];
  },
  now: Date,
): DemoNotification[] {
  const staleBefore = now.getTime() - 48 * HOUR_MS;
  const readAfter = (createdAt: Date, userId: string) =>
    createdAt.getTime() < staleBefore && userId !== demoEmployeeUserId
      ? new Date(createdAt.getTime() + 2 * HOUR_MS)
      : null;

  const notifications: DemoNotification[] = [];
  for (const request of requests) {
    const leaveTypeName = request.leaveTypeCode
      ? leaveTypeNames[request.leaveTypeCode]
      : null;
    const event = {
      requestId: '',
      employeeUserId: request.employeeUserId,
      employeeName: request.employeeName,
      kind: request.kind,
      leaveTypeName,
      startDate: request.startDate,
      endDate: request.endDate,
    };
    notifications.push({
      userId: hrUserId,
      ...submittedContent(event),
      createdAt: request.createdAt,
      readAt:
        request.status === PENDING
          ? null
          : (request.reviewedAt ?? readAfter(request.createdAt, hrUserId)),
    });
    if (
      request.reviewedAt &&
      (request.status === APPROVED || request.status === REJECTED)
    ) {
      notifications.push({
        userId: request.employeeUserId,
        ...reviewedContent({
          ...event,
          status: request.status,
          reviewNote: request.reviewNote,
        }),
        createdAt: request.reviewedAt,
        readAt: readAfter(request.reviewedAt, request.employeeUserId),
      });
    }
  }
  for (const userId of payslips.employeeUserIds) {
    notifications.push({
      userId,
      ...payslipReadyContent({
        payrollItemId: '',
        employeeUserId: userId,
        period: payslips.period,
      }),
      createdAt: payslips.publishedAt,
      readAt: readAfter(payslips.publishedAt, userId),
    });
  }
  return notifications;
}
