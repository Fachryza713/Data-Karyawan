const TZ = 'Asia/Jakarta';

export const MODE_LABEL = { office: 'Kantor', wfh: 'WFH', dinas: 'Dinas luar' };

/** Kategori log HR (log_status dari hr_attendance_log). */
export const LOG_STATUS = {
  tepat_waktu: { label: 'Tepat waktu', tone: 'success' },
  terlambat: { label: 'Terlambat', tone: 'warning' },
  cuti_sakit: { label: 'Cuti/sakit', tone: 'accent' },
  luar_radius: { label: 'Di luar radius', tone: 'danger' },
  belum_absen: { label: 'Belum absen', tone: 'neutral' },
  alpa: { label: 'Alpa', tone: 'danger' },
};

/** Label status mentah kolom attendances.status. */
export const STATUS_LABEL = {
  tepat_waktu: 'Tepat waktu',
  terlambat: 'Terlambat',
  pulang_cepat: 'Pulang cepat',
  cuti: 'Cuti',
  sakit: 'Sakit',
  izin: 'Izin',
  alpa: 'Alpa',
};

/** YYYY-MM-DD untuk Date di WIB. */
export const isoJakarta = (d = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

/** Tambah n hari ke tanggal YYYY-MM-DD (aritmetika UTC, bebas DST). */
export function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export const weekdayName = (iso) =>
  new Intl.DateTimeFormat('id-ID', { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));

export const isWeekendIso = (iso) => [0, 6].includes(new Date(`${iso}T00:00:00Z`).getUTCDay());

/**
 * Hari kerja (Senin–Jumat dan bukan libur) dari start sampai end, inklusif.
 * Aturan sama dengan HolidayService di backend; hanya untuk pratinjau, angka
 * final tetap dihitung server. holidays = Set tanggal YYYY-MM-DD.
 */
export function countWorkingDays(start, end, holidays) {
  if (!start || !end || end < start) return 0;
  let n = 0;
  for (let d = start; d <= end; d = addDays(d, 1)) {
    if (!isWeekendIso(d) && !holidays.has(d)) n += 1;
  }
  return n;
}

/** Status presensi dari API -> nilai lama yang dipakai komponen. */
const STATUS_FROM_API = {
  ON_TIME: 'tepat_waktu',
  LATE: 'terlambat',
  EARLY_LEAVE: 'pulang_cepat',
  LEAVE: 'cuti',
  SICK: 'sakit',
  PERMIT: 'izin',
  ABSENT: 'alpa',
};
const MODE_FROM_API = { OFFICE: 'office', WFH: 'wfh', BUSINESS_TRIP: 'dinas' };
export const modeFromApi = (mode) => (mode ? MODE_FROM_API[mode] ?? null : null);

/**
 * Presensi dari API (AttendanceResponseDto, atau ringkasan di /dashboard/me)
 * -> baris bentuk lama: clock_in_at, status 'tepat_waktu', mode 'office', dst.
 */
export function toAttendanceRow(dto) {
  if (!dto) return null;
  return {
    id: dto.id ?? null,
    date: dto.date ?? null,
    clock_in_at: dto.clockIn?.at ?? dto.clockInAt ?? null,
    clock_out_at: dto.clockOut?.at ?? dto.clockOutAt ?? null,
    clock_in_distance_m: dto.clockIn?.distanceM ?? null,
    clock_out_distance_m: dto.clockOut?.distanceM ?? null,
    status: STATUS_FROM_API[dto.status] ?? dto.status,
    late_minutes: dto.lateMinutes ?? 0,
    mode: modeFromApi(dto.mode),
  };
}

const csvCell = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Unduh CSV (dengan BOM agar Excel membaca UTF-8). */
export function downloadCsv(filename, header, rows) {
  const text = [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
  const blob = new Blob(['﻿', text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const mapsUrl = (lat, lng) => `https://www.google.com/maps?q=${lat},${lng}`;

/** "1,2 km" / "85 m". */
export function formatDistance(m) {
  if (m === null || m === undefined) return null;
  return m >= 1000 ? `${(m / 1000).toLocaleString('id-ID', { maximumFractionDigits: 1 })} km` : `${m} m`;
}
