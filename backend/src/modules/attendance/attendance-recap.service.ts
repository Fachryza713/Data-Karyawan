import {
  ConflictException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  buildPageMeta,
  pageToSkipTake,
} from '../../common/dto/pagination.dto.js';
import { Clock } from '../../common/time/clock.js';
import { toWibDateOnly } from '../../common/validation/date-only.js';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  type AppTransactionClient,
  PrismaService,
} from '../../prisma/prisma.service.js';
import { RedisLockService } from '../../redis/redis-lock.service.js';
import { csvCell, csvLine, CSV_BOM } from './attendance-csv.js';
import {
  assertRecapPeriod,
  monthBounds,
  RECAP_LOCK_PREFIX,
  RECAP_LOCK_TTL_MS,
  RecapMessages,
} from './attendance-recap.rules.js';
import type {
  AttendanceRecapDto,
  AttendanceRecapPageDto,
  ListRecapsQueryDto,
  RecapRebuildResponseDto,
} from './dto/attendance-recap.dto.js';

const RECAP_SELECT = {
  period: true,
  present: true,
  late: true,
  leave: true,
  sick: true,
  permit: true,
  absent: true,
  totalLateMinutes: true,
  updatedAt: true,
  employee: {
    select: {
      id: true,
      nip: true,
      fullName: true,
      department: { select: { id: true, name: true } },
      position: { select: { id: true, name: true } },
    },
  },
} as const satisfies Prisma.AttendanceMonthlyRecapSelect;

type RecapRow = Prisma.AttendanceMonthlyRecapGetPayload<{
  select: typeof RECAP_SELECT;
}>;

const toRecapDto = (row: RecapRow): AttendanceRecapDto => ({
  ...row,
  updatedAt: row.updatedAt.toISOString(),
});

export const RECAP_CSV_HEADER = [
  'NIP',
  'Nama',
  'Departemen',
  'Jabatan',
  'Periode',
  'Hadir',
  'Terlambat',
  'Cuti',
  'Sakit',
  'Izin',
  'Alpa',
  'Total menit terlambat',
];

/**
 * Hitung rekap satu bulan dengan SATU query agregasi (GROUP BY employee_id)
 * yang langsung di-upsert (INSERT ... SELECT ... ON CONFLICT DO UPDATE),
 * jadi aman dijalankan ulang. Rekap lama untuk karyawan yang tidak lagi
 * punya baris absensi di bulan itu dihapus di transaksi yang sama.
 *
 * Definisi: hadir = ada absen masuk (tepat waktu, terlambat, pulang cepat);
 * terlambat = absen masuk dengan menit terlambat > 0; cuti/sakit/izin/alpa =
 * status baris absensi.
 */
export async function upsertMonthlyRecap(
  tx: AppTransactionClient,
  period: string,
): Promise<{ employees: number; removed: number }> {
  const { start, end } = monthBounds(period);
  const employees = await tx.$executeRaw`
    INSERT INTO "attendance_monthly_recaps" (
      "id", "employee_id", "period", "present", "late", "leave", "sick",
      "permit", "absent", "total_late_minutes", "created_at", "updated_at"
    )
    SELECT gen_random_uuid(), a.employee_id, ${period},
      count(*) FILTER (WHERE a.clock_in_at IS NOT NULL),
      count(*) FILTER (WHERE a.clock_in_at IS NOT NULL AND a.late_minutes > 0),
      count(*) FILTER (WHERE a.status = 'LEAVE'),
      count(*) FILTER (WHERE a.status = 'SICK'),
      count(*) FILTER (WHERE a.status = 'PERMIT'),
      count(*) FILTER (WHERE a.status = 'ABSENT'),
      coalesce(sum(a.late_minutes) FILTER (WHERE a.clock_in_at IS NOT NULL), 0),
      now(), now()
    FROM attendances a
    WHERE a.date BETWEEN ${start}::date AND ${end}::date
    GROUP BY a.employee_id
    ON CONFLICT ("employee_id", "period") DO UPDATE SET
      "present" = EXCLUDED."present",
      "late" = EXCLUDED."late",
      "leave" = EXCLUDED."leave",
      "sick" = EXCLUDED."sick",
      "permit" = EXCLUDED."permit",
      "absent" = EXCLUDED."absent",
      "total_late_minutes" = EXCLUDED."total_late_minutes",
      "updated_at" = now()`;
  const removed = await tx.$executeRaw`
    DELETE FROM attendance_monthly_recaps r
    WHERE r.period = ${period}
      AND NOT EXISTS (
        SELECT 1 FROM attendances a
        WHERE a.employee_id = r.employee_id
          AND a.date BETWEEN ${start}::date AND ${end}::date
      )`;
  return { employees, removed };
}

/** Rekap absensi bulanan: hitung ulang (job/HR), daftar, dan ekspor CSV. */
@Injectable()
export class AttendanceRecapService {
  private readonly logger = new Logger(AttendanceRecapService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly lock: RedisLockService,
    private readonly clock: Clock,
  ) {}

  /**
   * Hitung ulang satu bulan di bawah lock Redis per periode (job dan
   * rebuild HR tidak berjalan bersamaan untuk bulan yang sama). Lock
   * sedang dipegang = 409.
   */
  async rebuild(period: string): Promise<RecapRebuildResponseDto> {
    assertRecapPeriod(period, toWibDateOnly(this.clock.now()));
    const key = `${RECAP_LOCK_PREFIX}${period}`;
    let token: string | null;
    try {
      token = await this.lock.acquire(key, RECAP_LOCK_TTL_MS);
    } catch {
      throw new ServiceUnavailableException(RecapMessages.lockUnavailable);
    }
    if (!token) {
      throw new ConflictException(RecapMessages.locked);
    }
    try {
      const result = await this.prisma.client.$transaction((tx) =>
        upsertMonthlyRecap(tx, period),
      );
      this.logger.log(
        `Rekap absensi ${period}: ${result.employees} karyawan, ${result.removed} dihapus`,
      );
      return { period, ...result };
    } finally {
      await this.lock.release(key, token).catch(() => undefined);
    }
  }

  async list(query: ListRecapsQueryDto): Promise<AttendanceRecapPageDto> {
    const where: Prisma.AttendanceMonthlyRecapWhereInput = {
      period: query.period,
      ...(query.departmentId
        ? { employee: { departmentId: query.departmentId } }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.client.attendanceMonthlyRecap.findMany({
        where,
        orderBy: [{ employee: { fullName: 'asc' } }, { id: 'asc' }],
        ...pageToSkipTake(query.page, query.limit),
        select: RECAP_SELECT,
      }),
      this.prisma.client.attendanceMonthlyRecap.count({ where }),
    ]);
    return {
      data: rows.map(toRecapDto),
      meta: buildPageMeta(query.page, query.limit, total),
    };
  }

  /** CSV UTF-8 (BOM) semua karyawan di periode, urut nama. */
  async exportCsv(period: string): Promise<{ filename: string; csv: string }> {
    const rows = await this.prisma.client.attendanceMonthlyRecap.findMany({
      where: { period },
      orderBy: [{ employee: { fullName: 'asc' } }, { id: 'asc' }],
      select: RECAP_SELECT,
    });
    const lines = [
      csvLine(RECAP_CSV_HEADER.map((cell) => csvCell(cell))),
      ...rows.map((row) =>
        csvLine([
          csvCell(row.employee.nip, { text: true }),
          csvCell(row.employee.fullName, { text: true }),
          csvCell(row.employee.department.name, { text: true }),
          csvCell(row.employee.position.name, { text: true }),
          csvCell(row.period),
          csvCell(row.present),
          csvCell(row.late),
          csvCell(row.leave),
          csvCell(row.sick),
          csvCell(row.permit),
          csvCell(row.absent),
          csvCell(row.totalLateMinutes),
        ]),
      ),
    ];
    return {
      filename: `rekap_absensi_${period}.csv`,
      csv: CSV_BOM + lines.join(''),
    };
  }
}
