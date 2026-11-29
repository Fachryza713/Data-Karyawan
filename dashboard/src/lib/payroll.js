import { useCallback, useMemo } from 'react';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage } from '../api/client';
import {
  createPayrollPeriod,
  finalizePayroll,
  getEmployerContributions,
  getPayrollPeriod,
  getPayrollPeriods,
  getPayslipStatus,
  markPayrollPaid,
  regeneratePayslips,
  reopenPayroll,
  runPayroll,
  updatePayrollItem,
} from '../api/payroll';
import { queryKeys } from '../api/queryKeys';
import { isoJakarta } from './attendance';

export const RUN_STATUS = {
  draft: { label: 'Draft', tone: 'warning' },
  final: { label: 'Final', tone: 'accent' },
  paid: { label: 'Dibayar', tone: 'success' },
};

/** Komponen kontribusi BPJS bagian perusahaan (kunci lama, dipetakan dari BPJS_KES/JHT/JP/JKK/JKM). */
export const EMPLOYER_PARTS = [
  { key: 'bpjs_kes', label: 'BPJS Kesehatan' },
  { key: 'jht', label: 'JHT' },
  { key: 'jp', label: 'Jaminan Pensiun' },
  { key: 'jkk', label: 'JKK' },
  { key: 'jkm', label: 'JKM' },
];

export const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export { periodLabel, periodMonth } from './format';

/** Periode bulan ini (WIB), "YYYY-MM". */
export const currentPeriod = () => isoJakarta().slice(0, 7);

/** Angka dengan pemisah ribuan tanpa "Rp" (untuk input). */
export const groupDigits = (n) => (n === '' || n == null ? '' : Number(n).toLocaleString('id-ID'));
/** "1.500.000" -> 1500000; kosong -> 0. */
export const parseDigits = (s) => Number(String(s).replace(/\D/g, '') || 0);

export const bpjsEmployee = (s) => Number(s.bpjs_kes) + Number(s.bpjs_jht) + Number(s.bpjs_jp);

/** Pesan error API yang aman ditampilkan (pesan 4xx dari server sudah Bahasa Indonesia). */
export const payrollError = (error, fallback = 'Gagal memproses payroll. Coba lagi.') => errorMessage(error, fallback);

const statusFromApi = (s) => (s ? String(s).toLowerCase() : s);

/** EmployerContributionsDto -> kunci lama (EMPLOYER_PARTS) + total. */
const toEmployer = (ec) => ({
  bpjs_kes: ec?.BPJS_KES ?? '0',
  jht: ec?.JHT ?? '0',
  jp: ec?.JP ?? '0',
  jkk: ec?.JKK ?? '0',
  jkm: ec?.JKM ?? '0',
  total: ec?.total ?? '0',
});

/** PayrollPeriodResponseDto -> run bentuk lama. */
const toRun = (p) => ({
  id: p.id,
  period: p.period,
  status: statusFromApi(p.status),
  finalized_at: p.finalizedAt,
  paid_at: p.paidAt,
  created_at: p.createdAt,
});

/** PayrollItemResponseDto -> slip bentuk lama. API belum mengirim foto karyawan (avatar memakai inisial). */
const toSlip = (i) => ({
  id: i.id,
  employee_id: i.employeeId,
  base_salary: i.baseSalary,
  allowance: i.fixedAllowance,
  bonus: i.bonus,
  gross: i.gross,
  bpjs_kes: i.bpjsKes,
  bpjs_jht: i.bpjsJht,
  bpjs_jp: i.bpjsJp,
  pph21: i.pph21,
  other_deductions: i.otherDeductions,
  net: i.net,
  employer_contributions: toEmployer(i.employerContributions),
  note: i.note,
  updated_at: i.updatedAt,
  employee: { full_name: i.employeeName, nip: i.nip, photo_url: null, division: { name: i.departmentName } },
});

const byEmployeeName = (a, b) => (a.employee.full_name ?? '').localeCompare(b.employee.full_name ?? '', 'id');

/**
 * Daftar periode payroll + total per periode. Daftar dari API hanya berisi jumlah slip dan
 * total neto, jadi total bruto, potongan, dan iuran perusahaan diambil dari detail tiap periode
 * (cache dibagi dengan halaman detail). Kolom bernilai null selama detail masih dimuat.
 */
export function usePayrollRuns() {
  const list = useQuery({ queryKey: queryKeys.payrollPeriods, queryFn: getPayrollPeriods });
  const periods = list.data ?? [];
  const details = useQueries({
    queries: periods.map((p) => ({ queryKey: queryKeys.payrollPeriod(p.id), queryFn: () => getPayrollPeriod(p.id) })),
  });
  const totalsById = Object.fromEntries(details.map((d, i) => [periods[i].id, d.data?.totals]));
  const rows = periods
    .slice()
    .sort((a, b) => b.period.localeCompare(a.period))
    .map((p) => {
      const t = totalsById[p.id];
      return {
        ...toRun(p),
        employee_count: p.itemCount,
        total_net: p.totalNet,
        total_gross: t?.gross ?? null,
        total_bpjs_pph21: t ? Number(t.bpjsKes) + Number(t.bpjsJht) + Number(t.bpjsJp) + Number(t.pph21) : null,
        total_employer: t?.employer.total ?? null,
      };
    });
  return { loading: list.isFetching, error: list.error ?? null, rows, reload: list.refetch };
}

/**
 * Satu periode (berdasarkan "YYYY-MM") + seluruh slipnya, urut nama karyawan.
 * run null setelah selesai memuat = periode belum dibuat.
 */
export function usePayrollRun(period) {
  const list = useQuery({ queryKey: queryKeys.payrollPeriods, queryFn: getPayrollPeriods, enabled: !!period });
  const summary = list.data?.find((p) => p.period === period) ?? null;
  const detail = useQuery({
    queryKey: queryKeys.payrollPeriod(summary?.id),
    queryFn: () => getPayrollPeriod(summary.id),
    enabled: !!summary,
  });
  const run = useMemo(() => (detail.data ? toRun(detail.data) : null), [detail.data]);
  const slips = useMemo(() => (detail.data?.items ?? []).map(toSlip).sort(byEmployeeName), [detail.data]);

  const { refetch: refetchList } = list;
  const { refetch: refetchDetail } = detail;
  const reload = useCallback(async () => {
    await refetchList();
    if (summary) await refetchDetail();
  }, [refetchList, refetchDetail, summary]);

  return {
    loading: !period ? false : list.isPending || (!!summary && detail.isPending),
    error: list.error ?? detail.error ?? null,
    run,
    slips,
    reload,
  };
}

/** Jumlahkan kolom slip + kontribusi perusahaan. */
export function sumSlips(slips) {
  const t = {
    base_salary: 0,
    allowance: 0,
    bonus: 0,
    gross: 0,
    bpjs_kes: 0,
    bpjs_jht: 0,
    bpjs_jp: 0,
    bpjs: 0,
    pph21: 0,
    other_deductions: 0,
    net: 0,
    employer: { total: 0 },
  };
  EMPLOYER_PARTS.forEach((p) => {
    t.employer[p.key] = 0;
  });
  slips.forEach((s) => {
    ['base_salary', 'allowance', 'bonus', 'gross', 'bpjs_kes', 'bpjs_jht', 'bpjs_jp', 'pph21', 'other_deductions', 'net'].forEach((k) => {
      t[k] += Number(s[k] ?? 0);
    });
    t.bpjs += bpjsEmployee(s);
    const ec = s.employer_contributions ?? {};
    EMPLOYER_PARTS.forEach((p) => {
      t.employer[p.key] += Number(ec[p.key] ?? 0);
    });
    t.employer.total += Number(ec.total ?? 0);
  });
  return t;
}

/** Skipped dari hasil run -> bentuk lama ({ full_name }). */
const toSkipped = (rows) => (rows ?? []).map((s) => ({ id: s.employeeId, nip: s.nip, full_name: s.fullName }));

/** Invalidasi daftar periode, beranda HR, dan (opsional) detail satu periode. */
function usePayrollInvalidate() {
  const queryClient = useQueryClient();
  return useCallback(
    (periodId) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.payrollPeriods, exact: true }),
        queryClient.invalidateQueries({ queryKey: queryKeys.hrDashboard }),
        periodId && queryClient.invalidateQueries({ queryKey: queryKeys.payrollPeriod(periodId) }),
      ]),
    [queryClient],
  );
}

/**
 * Buat payroll: periode DRAFT lalu langsung dihitung (POST /run). Jika perhitungan gagal
 * (mis. tarif BPJS belum lengkap), periode tetap dibuat dan `runError` berisi pesannya.
 * Hasil: { payslips, skipped, runError }.
 */
export function useCreatePayroll() {
  const invalidate = usePayrollInvalidate();
  return useMutation({
    mutationFn: async (period) => {
      const created = await createPayrollPeriod(period);
      try {
        const result = await runPayroll(created.id);
        return { payslips: result.totals.itemCount, skipped: toSkipped(result.skipped), runError: null };
      } catch (error) {
        return { payslips: 0, skipped: [], runError: payrollError(error, 'Slip gagal dihitung. Klik Hitung ulang.') };
      }
    },
    onSettled: () => invalidate(),
  });
}

/**
 * Aksi satu periode. Fungsi melempar ApiError (409 = status berubah di tab lain).
 * saveItem(slip, { bonus?, pph21?, other_deductions?, note? }) menyimpan hanya kolom yang diubah.
 */
export function usePayrollActions(periodId) {
  const queryClient = useQueryClient();
  const invalidate = usePayrollInvalidate();
  return useMemo(() => {
    const detailKey = queryKeys.payrollPeriod(periodId);
    const setDetail = (dto) => queryClient.setQueryData(detailKey, dto);
    const transition =
      (fn) =>
      async (...args) => {
        const dto = await fn(periodId, ...args);
        setDetail(dto);
        await invalidate();
        // Slip terbit/ditarik: status PDF berubah.
        queryClient.invalidateQueries({ queryKey: queryKeys.payslipStatus(periodId) });
        return dto;
      };
    return {
      async saveItem(slip, patch) {
        const body = {};
        if ('bonus' in patch) body.bonus = String(patch.bonus);
        if ('pph21' in patch) body.pph21 = String(patch.pph21);
        if ('other_deductions' in patch) body.otherDeductions = String(patch.other_deductions);
        if ('note' in patch) body.note = patch.note;
        const item = await updatePayrollItem(slip.id, body);
        // Respons yang lebih lama dari data yang sudah tampil diabaikan (dua simpanan beruntun).
        queryClient.setQueryData(detailKey, (old) =>
          old
            ? {
                ...old,
                items: old.items.map((x) => (x.id === item.id && !(Date.parse(item.updatedAt) < Date.parse(x.updatedAt)) ? item : x)),
              }
            : old,
        );
        invalidate();
        queryClient.invalidateQueries({ queryKey: queryKeys.payrollContributions(periodId) });
        return item;
      },
      async recalc() {
        const result = await runPayroll(periodId);
        await invalidate(periodId);
        queryClient.invalidateQueries({ queryKey: queryKeys.payrollContributions(periodId) });
        return { payslips: result.totals.itemCount, skipped: toSkipped(result.skipped) };
      },
      finalize: transition(finalizePayroll),
      markPaid: transition(markPayrollPaid),
      reopen: transition(reopenPayroll),
    };
  }, [periodId, queryClient, invalidate]);
}

/** Rekap iuran BPJS bagian perusahaan satu periode (kunci lama EMPLOYER_PARTS + total). */
export function useEmployerContributions(periodId) {
  const query = useQuery({
    queryKey: queryKeys.payrollContributions(periodId),
    queryFn: () => getEmployerContributions(periodId),
    enabled: !!periodId,
    select: (r) => toEmployer(r.totals),
  });
  return { loading: !!periodId && query.isPending, error: query.error ?? null, totals: query.data ?? null };
}

const PDF_POLL_MS = 5000;

/**
 * Status pembuatan PDF slip (hanya FINAL/PAID). Dimuat ulang tiap 5 detik selama masih ada
 * slip QUEUED. regenerate(scope) membuat ulang PDF 'FAILED' (default) atau 'ALL'.
 */
export function usePayslipStatus(periodId, enabled) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: queryKeys.payslipStatus(periodId),
    queryFn: () => getPayslipStatus(periodId),
    enabled: !!periodId && enabled,
    refetchInterval: (q) => (q.state.data?.counts.QUEUED > 0 ? PDF_POLL_MS : false),
  });
  const regenerate = useMutation({
    mutationFn: (scope) => regeneratePayslips(periodId, scope),
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.payslipStatus(periodId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.hrDashboard }),
      ]),
  });
  return {
    loading: query.isPending && query.fetchStatus !== 'idle',
    error: query.error ?? null,
    status: query.data ?? null,
    reload: query.refetch,
    regenerate,
  };
}
