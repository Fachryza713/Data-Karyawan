import { UnprocessableEntityException } from '@nestjs/common';

/** "YYYY-MM". */
export const RECAP_PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Job rekap: tanggal 1 pukul 01:00 WIB, untuk bulan sebelumnya. */
export const RECAP_CRON = '0 1 1 * *';
export const RECAP_LOCK_PREFIX = 'hris:lock:attendance-recap:';
export const RECAP_LOCK_TTL_MS = 10 * 60 * 1000;

export const RecapMessages = {
  futurePeriod:
    'Rekap hanya bisa dihitung untuk bulan berjalan atau sebelumnya',
  locked: 'Rekap periode ini sedang dihitung. Coba lagi sebentar.',
  lockUnavailable: 'Lock Redis tidak tersedia; rekap tidak dijalankan',
} as const;

/** Tanggal pertama dan terakhir bulan "YYYY-MM" ("YYYY-MM-DD"). */
export function monthBounds(period: string): { start: string; end: string } {
  const [year, month] = period
    .split('-')
    .map((part) => Number.parseInt(part, 10));
  const end = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  return { start: `${period}-01`, end };
}

/** Bulan sebelum tanggal "YYYY-MM-DD" (untuk job tanggal 1). */
export function previousPeriod(today: string): string {
  const [year, month] = today
    .split('-')
    .map((part) => Number.parseInt(part, 10));
  return month === 1
    ? `${year - 1}-12`
    : `${year}-${String(month - 1).padStart(2, '0')}`;
}

/** 422 untuk bulan setelah bulan berjalan (belum ada absensi). */
export function assertRecapPeriod(period: string, today: string): void {
  if (period > today.slice(0, 7)) {
    throw new UnprocessableEntityException(RecapMessages.futurePeriod);
  }
}
