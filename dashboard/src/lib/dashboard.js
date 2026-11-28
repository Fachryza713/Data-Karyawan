import { useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getHolidays, getMyAttendanceMonth } from '../api/attendance';
import { getMyDashboard } from '../api/dashboard';
import { getMyPayslip } from '../api/payroll';
import { queryKeys } from '../api/queryKeys';
import { addDays, countWorkingDays, isoJakarta } from './attendance';
import { useMyBenefits } from './benefits';
import { slipStatusFromApi, toSlip } from './payslip';

const lastDayOfMonth = (month) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

/**
 * Data beranda karyawan dalam bentuk lama (leave, payslip, benefits, month, ...).
 *
 * Inti dari GET /dashboard/me; dilengkapi query yang juga dipakai halaman lain
 * (cache TanStack dibagi): rekap bulan dari /attendances/me?month=, hari kerja
 * tersisa dari /holidays, tanggal terbit + rekening slip dari /payslips/me/:id,
 * dan daftar manfaat dari /benefits/me. Bagian pelengkap boleh menyusul;
 * `parts` memberi tahu kartu mana yang masih memuat.
 */
export function useMyDashboard() {
  const today = isoJakarta();
  const month = today.slice(0, 7);
  const year = Number(today.slice(0, 4));

  const core = useQuery({ queryKey: queryKeys.dashboard, queryFn: getMyDashboard });
  const monthQuery = useQuery({ queryKey: queryKeys.attendanceMonth(month), queryFn: () => getMyAttendanceMonth(month) });
  const holidaysQuery = useQuery({ queryKey: queryKeys.holidays(year), queryFn: () => getHolidays(year), staleTime: 60 * 60_000 });
  const latest = core.data?.latestPayslip ?? null;
  const slipQuery = useQuery({
    queryKey: queryKeys.payslip(latest?.periodId),
    queryFn: () => getMyPayslip(latest.periodId),
    enabled: !!latest,
    select: toSlip,
  });
  const benefits = useMyBenefits();

  const data = useMemo(() => {
    const d = core.data;
    if (!d) return null;
    const summary = monthQuery.data?.summary;
    const holidays = holidaysQuery.data;
    const slip = slipQuery.data;
    return {
      leave: d.leaveBalance
        ? {
            year: d.leaveBalance.year,
            quota: d.leaveBalance.quota,
            used: d.leaveBalance.used,
            remaining: d.leaveBalance.remaining,
            pending_days: d.leaveBalance.pendingDays,
            // Pengajuan menunggu tidak memesan kuota di server (dicek saat approve).
            available: d.leaveBalance.remaining,
          }
        : null,
      pending_requests: d.pendingRequests,
      payslip: latest
        ? {
            period: latest.period,
            status: slipStatusFromApi(latest.status),
            net: latest.net,
            paid_at: latest.paidAt,
            finalized_at: slip?.run.finalized_at ?? null,
            bank_name: slip?.bank_name ?? null,
            bank_account_last4: slip?.bank_account_last4 ?? null,
          }
        : null,
      // Server tidak memperlihatkan periode DRAFT ke karyawan.
      payslip_processing: null,
      benefits: benefits.rows,
      benefits_active: d.activeBenefits,
      month:
        summary && holidays
          ? {
              period: month,
              hadir: summary.present,
              terlambat: summary.late,
              cuti_izin: summary.leave + summary.sick + summary.permit,
              hari_kerja_tersisa: countWorkingDays(addDays(today, 1), lastDayOfMonth(month), new Set(holidays.map((h) => h.date))),
            }
          : null,
    };
  }, [core.data, monthQuery.data, holidaysQuery.data, slipQuery.data, latest, benefits.rows, month, today]);

  const { refetch: refetchCore } = core;
  const { refetch: refetchMonth } = monthQuery;
  const { refetch: refetchHolidays } = holidaysQuery;
  const { reload: reloadBenefits } = benefits;
  const reload = useCallback(
    () => Promise.all([refetchCore(), refetchMonth(), refetchHolidays(), reloadBenefits()]),
    [refetchCore, refetchMonth, refetchHolidays, reloadBenefits],
  );

  return {
    loading: core.isPending,
    error: core.error ?? null,
    data,
    reload,
    parts: { payslip: !!latest && slipQuery.isPending, benefits: benefits.loading },
  };
}

const TZ = 'Asia/Jakarta';
const hourFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' });

/** Jam sekarang (0–23) di WIB, tidak bergantung zona waktu perangkat. */
export const hourJakarta = (d = new Date()) => Number(hourFmt.format(d));

/** Sapaan menurut jam WIB: pagi 04–10, siang 11–14, sore 15–17, malam 18–03. */
export function greetingFor(hour) {
  if (hour >= 4 && hour < 11) return 'Selamat pagi';
  if (hour >= 11 && hour < 15) return 'Selamat siang';
  if (hour >= 15 && hour < 18) return 'Selamat sore';
  return 'Selamat malam';
}
