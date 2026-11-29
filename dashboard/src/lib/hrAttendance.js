import { useCallback, useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import { exportAttendanceCsv, getAttendanceLog, getAttendanceSummary } from '../api/attendance';
import { saveResponseAsFile } from '../api/download';
import { listEmployees } from '../api/employees';
import { fetchAllPages } from '../api/pagination';
import { queryKeys } from '../api/queryKeys';
import { toAttendanceRow } from './attendance';

/*
 * Log presensi HR satu tanggal. Server mengirim satu baris per karyawan (termasuk
 * yang belum absen, status NOT_YET); semua halaman diambil supaya filter divisi,
 * status, dan pencarian tetap instan di klien seperti sebelumnya.
 */

/**
 * Kategori log di UI. "luar_radius" = absen WFH/dinas luar dan "cuti_sakit" = cuti, sakit,
 * izin tidak punya padanan langsung di filter status server, jadi dihitung di sini.
 * Pulang cepat dikategorikan dari keterlambatan masuknya.
 */
function logStatusOf(status, row) {
  if (status === 'NOT_YET') return 'belum_absen';
  if (status === 'ABSENT') return 'alpa';
  if (status === 'LEAVE' || status === 'SICK' || status === 'PERMIT') return 'cuti_sakit';
  if (row.clock_in_at && (row.mode === 'wfh' || row.mode === 'dinas')) return 'luar_radius';
  if (status === 'LATE') return 'terlambat';
  if (status === 'EARLY_LEAVE') return row.late_minutes > 0 ? 'terlambat' : 'tepat_waktu';
  return 'tepat_waktu';
}

/** Status tanpa catatan presensi (mis. cuti dari pengajuan) -> label status lama. */
const STATUS_WITHOUT_RECORD = { LEAVE: 'cuti', SICK: 'sakit', PERMIT: 'izin', ABSENT: 'alpa' };

/** AttendanceLogItemDto -> baris log bentuk lama (dipakai tabel, filter, dan modal detail). */
function toLogRow(item, { isWorkday, officeName }) {
  const a = item.attendance;
  const base = toAttendanceRow(a) ?? {
    id: null,
    clock_in_at: null,
    clock_out_at: null,
    clock_in_distance_m: null,
    clock_out_distance_m: null,
    status: null,
    late_minutes: 0,
    mode: null,
  };
  const row = {
    ...base,
    status: base.status ?? STATUS_WITHOUT_RECORD[item.status] ?? null,
    attendance_id: base.id,
    employee_id: item.employee.id,
    full_name: item.employee.fullName,
    nip: item.employee.nip,
    division_id: item.employee.department?.id ?? null,
    division_name: item.employee.department?.name ?? null,
    position_name: item.employee.position?.name ?? null,
    office_name: officeName ?? null,
    date: item.date,
    is_workday: isWorkday,
    clock_in_lat: a?.clockIn?.lat ?? null,
    clock_in_lng: a?.clockIn?.lng ?? null,
    clock_in_accuracy_m: a?.clockIn?.accuracyM ?? null,
    clock_out_lat: a?.clockOut?.lat ?? null,
    clock_out_lng: a?.clockOut?.lng ?? null,
    clock_out_accuracy_m: a?.clockOut?.accuracyM ?? null,
  };
  row.log_status = logStatusOf(item.status, row);
  return row;
}

/**
 * Ringkasan untuk kartu metrik. Total, cuti/sakit/izin, belum absen, dan alpa dari
 * /attendances/summary; tepat waktu, terlambat, dan di luar radius dari log karena
 * server belum memisahkan absen WFH/dinas (dan rata-rata terlambat) di ringkasan.
 */
function buildSummary(summary, rows) {
  if (!summary) return null;
  const c = summary.byStatus;
  const count = (status) => rows.filter((r) => r.log_status === status).length;
  const late = rows.filter((r) => r.log_status === 'terlambat');
  return {
    total: summary.total,
    tepat_waktu: count('tepat_waktu'),
    terlambat: late.length,
    avg_late_minutes: late.length ? Math.round(late.reduce((n, r) => n + r.late_minutes, 0) / late.length) : 0,
    cuti_sakit: c.LEAVE + c.SICK + c.PERMIT,
    luar_radius: count('luar_radius'),
    belum_absen: c.NOT_YET,
    alpa: c.ABSENT,
  };
}

/** Nama kantor per karyawan (log presensi belum menyertakan kantor). */
const fetchEmployeeOffices = async () => {
  const rows = await fetchAllPages(listEmployees, { status: 'active' });
  return Object.fromEntries(rows.map((e) => [e.id, e.officeLocation?.name ?? null]));
};

/** Log + ringkasan presensi satu tanggal (YYYY-MM-DD) untuk HR. */
export function useAttendanceLog(date) {
  const [log, summary, offices] = useQueries({
    queries: [
      { queryKey: queryKeys.hrAttendanceLog(date), queryFn: () => fetchAllPages(getAttendanceLog, { date }) },
      { queryKey: queryKeys.hrAttendanceSummary(date), queryFn: () => getAttendanceSummary(date) },
      { queryKey: queryKeys.hrEmployeeOffices, queryFn: fetchEmployeeOffices, staleTime: 5 * 60_000 },
    ],
  });

  const isWorkday = summary.data?.isWorkingDay ?? true;
  const rows = useMemo(
    () => (log.data ?? []).map((item) => toLogRow(item, { isWorkday, officeName: offices.data?.[item.employee.id] })),
    [log.data, offices.data, isWorkday],
  );
  const stats = useMemo(() => buildSummary(summary.data, rows), [summary.data, rows]);

  const { refetch: refetchLog } = log;
  const { refetch: refetchSummary } = summary;
  const reload = useCallback(() => Promise.all([refetchLog(), refetchSummary()]), [refetchLog, refetchSummary]);

  return {
    // Nama kantor hanya pelengkap; gagal dimuat tidak memblokir log.
    loading: log.isFetching || summary.isFetching,
    error: log.error ?? summary.error ?? null,
    rows,
    summary: stats,
    isWorkday,
    reload,
  };
}

/**
 * Unduh CSV log presensi rentang from..to (dibuat server, maks 93 hari).
 * Mengembalikan jumlah baris data di file.
 */
export async function exportAttendanceLog(from, to) {
  const res = await exportAttendanceCsv({ from, to });
  const blob = await saveResponseAsFile(res, `absensi_${from === to ? from : `${from}_${to}`}.csv`);
  const lines = (await blob.text()).split(/\r?\n/).filter((line) => line.trim() !== '');
  return Math.max(0, lines.length - 1);
}
