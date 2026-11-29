import { useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { exportAttendanceRecap, rebuildAttendanceRecap } from '../api/attendance';
import { isApiError } from '../api/client';
import { getHrDashboard } from '../api/dashboard';
import { saveResponseAsFile } from '../api/download';
import { queryKeys } from '../api/queryKeys';
import { formatDate, formatRupiah } from './hr';
import { formatDistance, isoJakarta, MODE_LABEL } from './attendance';
import { useAttendanceLog } from './hrAttendance';
import { usePendingRequests } from './hrRequests';
import { periodLabel } from './payroll';

const KPI_STATUS = { DRAFT: 'draft', ACTIVE: 'aktif', CLOSED: 'selesai' };

/** "2026-11" -> "2026-11-30". */
const periodEnd = (period) => {
  const [y, m] = period.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

/** AttendanceSummaryResponseDto -> kategori kehadiran beranda. */
const fromDashboardSummary = (a) => {
  const c = a.byStatus;
  return {
    total: a.total,
    tepat_waktu: c.ON_TIME + c.EARLY_LEAVE,
    terlambat: c.LATE,
    luar_radius: 0,
    cuti_sakit: c.LEAVE + c.SICK + c.PERMIT,
    alpa: c.ABSENT,
    belum_absen: c.NOT_YET,
  };
};

/**
 * Angka beranda HR dalam bentuk lama. Inti dari GET /dashboard/hr; dilengkapi data yang
 * belum ada di sana dan dibagi cache dengan halaman lain: rincian kehadiran hari ini
 * (termasuk WFH/dinas di luar radius) dari log presensi, dan pengajuan terdekat dari antrean.
 */
export function useHrDashboard() {
  const today = isoJakarta();
  const query = useQuery({ queryKey: queryKeys.hrDashboard, queryFn: getHrDashboard });
  const log = useAttendanceLog(today);
  const pending = usePendingRequests();

  const data = useMemo(() => {
    const d = query.data;
    if (!d) return null;
    const nearest = pending.rows[0] ?? null;
    const outside = log.rows
      .filter((r) => r.log_status === 'luar_radius')
      .map((r) => ({ name: r.full_name, distance_m: r.clock_in_distance_m, office: r.office_name ?? 'kantor', mode: r.mode }));
    return {
      today: d.today,
      is_workday: d.isWorkday,
      employees: { active: d.employees.active, divisions: d.employees.departments, positions: d.employees.positions },
      // Log gagal dimuat: pakai ringkasan dashboard (tanpa pemisahan WFH/dinas).
      attendance: log.summary ?? (log.error ? fromDashboardSummary(d.attendanceToday) : null),
      pending_requests: {
        count: pending.loading && pending.rows.length === 0 ? d.pendingRequests.total : pending.rows.length,
        leave: d.pendingRequests.leave,
        remote: d.pendingRequests.wfh + d.pendingRequests.businessTrip,
        nearest_start: nearest?.start_date ?? null,
        nearest_name: nearest?.employee.full_name ?? null,
      },
      payroll: {
        period: d.payroll.period,
        period_end: periodEnd(d.payroll.period),
        // Jumlah karyawan yang ikut dihitung belum ada di API; dipakai jumlah karyawan aktif.
        eligible: d.employees.active,
        failed_payslips: d.payroll.failedPayslips,
        run: d.payroll.status
          ? { status: d.payroll.status.toLowerCase(), total_net: d.payroll.totalNet, employee_count: d.payroll.itemCount }
          : null,
      },
      kpi: d.kpi
        ? {
            name: d.kpi.name,
            status: KPI_STATUS[d.kpi.status] ?? d.kpi.status,
            deadline: d.kpi.deadline,
            total: d.kpi.total,
            done: d.kpi.finalized,
            draft: null,
            average: d.kpi.averageScore,
          }
        : null,
      outside_radius: outside,
    };
  }, [query.data, log.rows, log.summary, log.error, pending.rows, pending.loading]);

  const { refetch } = query;
  const { reload: reloadLog } = log;
  const reload = useCallback(() => Promise.all([refetch(), reloadLog()]), [refetch, reloadLog]);

  return { loading: query.isFetching, error: query.error ?? null, data, reload };
}

/** Selisih hari kalender a - b untuk tanggal "YYYY-MM-DD". */
const daysBetween = (a, b) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);

/** "hari ini" / "besok" / "3 hari lagi" / "lewat 5 hari". */
export function dueText(due, today) {
  const n = daysBetween(due, today);
  if (n === 0) return 'hari ini';
  if (n === 1) return 'besok';
  if (n > 1) return `${n} hari lagi`;
  return `lewat ${-n} hari`;
}

/**
 * Daftar "Perlu tindakan" dari useHrDashboard(), urut tenggat terdekat.
 * Item dengan jumlah 0 tidak dimasukkan. `to` = sub-path di bawah /hr.
 */
export function buildTasks(d) {
  if (!d) return [];
  const today = d.today;
  const tasks = [];

  const pr = d.pending_requests;
  if (pr?.count > 0) {
    const kinds = [pr.leave && `${pr.leave} cuti/izin`, pr.remote && `${pr.remote} WFH/dinas`].filter(Boolean).join(' · ');
    const nearest = pr.nearest_start ? ` · mulai terdekat ${formatDate(pr.nearest_start)} (${pr.nearest_name})` : '';
    tasks.push({
      key: 'requests',
      label: 'Pengajuan menunggu persetujuan',
      detail: `${kinds}${nearest}`,
      count: pr.count,
      due: pr.nearest_start ?? today,
      tone: (pr.nearest_start ?? today) <= today ? 'danger' : 'warning',
      to: 'kehadiran',
    });
  }

  const out = d.outside_radius ?? [];
  if (out.length > 0) {
    const first = out[0];
    tasks.push({
      key: 'radius',
      label: 'Presensi di luar radius kantor hari ini',
      detail:
        `${first.name} · ${formatDistance(first.distance_m)} dari ${first.office}` +
        `${first.mode && first.mode !== 'office' ? ` (${MODE_LABEL[first.mode]})` : ''}` +
        `${out.length > 1 ? ` · +${out.length - 1} lainnya` : ''}`,
      count: out.length,
      due: today,
      tone: 'danger',
      to: 'kehadiran',
    });
  }

  const kpi = d.kpi;
  const notFinal = kpi ? kpi.total - kpi.done : 0;
  if (kpi?.status === 'aktif' && notFinal > 0) {
    tasks.push({
      key: 'kpi',
      label: `KPI ${kpi.name} belum dinilai`,
      detail: `Tenggat ${formatDate(kpi.deadline)}${kpi.draft ? ` · ${kpi.draft} masih draft` : ''}`,
      count: notFinal,
      due: kpi.deadline,
      tone: kpi.deadline < today ? 'danger' : 'neutral',
      to: 'kpi/penilaian',
    });
  }

  const pay = d.payroll;
  if (pay?.run?.status === 'draft') {
    tasks.push({
      key: 'payroll',
      label: `Payroll ${periodLabel(pay.period)} masih draft`,
      detail: `${pay.run.employee_count} slip · ${formatRupiah(pay.run.total_net)} · finalisasi sebelum ${formatDate(pay.period_end)}`,
      count: null,
      due: pay.period_end,
      tone: 'accent',
      to: `penggajian/${pay.period}`,
    });
  }
  if (pay?.failed_payslips > 0) {
    tasks.push({
      key: 'payslip-pdf',
      label: 'Slip PDF gagal dibuat',
      detail: `Payroll ${periodLabel(pay.period)} · buat ulang dari halaman payroll`,
      count: pay.failed_payslips,
      due: today,
      tone: 'danger',
      to: `penggajian/${pay.period}`,
    });
  }

  return tasks.sort((a, b) => a.due.localeCompare(b.due));
}

/**
 * Unduh rekap absensi satu bulan (CSV dari server). Rekap dihitung ulang dulu supaya
 * bulan berjalan ikut terisi; jika sedang dihitung proses lain (409) ekspor tetap jalan.
 * Mengembalikan ApiError atau null.
 */
export async function downloadMonthlyReport(period) {
  try {
    try {
      await rebuildAttendanceRecap(period);
    } catch (error) {
      if (!isApiError(error) || error.status !== 409) throw error;
    }
    const res = await exportAttendanceRecap(period);
    await saveResponseAsFile(res, `rekap_absensi_${period}.csv`);
    return null;
  } catch (error) {
    return error;
  }
}
