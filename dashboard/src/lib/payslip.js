import { useMutation, useQuery } from '@tanstack/react-query';
import { getMyPayslip, getMyPayslipPdf, getMyPayslips } from '../api/payroll';
import { queryKeys } from '../api/queryKeys';

/** Status slip dari sisi karyawan (status run). */
export const SLIP_STATUS = {
  draft: { label: 'Belum terbit', tone: 'neutral' },
  final: { label: 'Terbit', tone: 'accent' },
  paid: { label: 'Ditransfer', tone: 'success' },
};

export const isPublished = (status) => status === 'final' || status === 'paid';

const dateFmt = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' });
/** "22 November 2026" (WIB) dari timestamptz. */
export const dateJakarta = (ts) => (ts ? dateFmt.format(new Date(ts)) : '—');

/** "BCA •••• 8821". */
export const accountText = (bank, last4) => (bank && last4 ? `${bank} •••• ${last4}` : bank || '—');

/** Status periode dari API (DRAFT/FINAL/PAID) -> kunci SLIP_STATUS. */
export const slipStatusFromApi = (status) => (status ? String(status).toLowerCase() : status);

/** PayslipSummaryDto -> baris periode bentuk lama (payslip_id = periodId). */
const toPeriodRow = (p) => ({
  period: p.period,
  status: slipStatusFromApi(p.status),
  gross: p.gross,
  net: p.net,
  paid_at: p.paidAt,
  payslip_id: p.periodId,
});
const selectPeriods = (rows) => rows.map(toPeriodRow);

/** PayslipResponseDto -> slip bentuk lama (uang tetap string desimal dari server). */
export function toSlip(dto) {
  return {
    id: dto.periodId,
    base_salary: dto.earnings.baseSalary,
    allowance: dto.earnings.fixedAllowance,
    bonus: dto.earnings.bonus,
    gross: dto.earnings.gross,
    bpjs_kes: dto.deductions.bpjsKes,
    bpjs_jht: dto.deductions.bpjsJht,
    bpjs_jp: dto.deductions.bpjsJp,
    pph21: dto.deductions.pph21,
    other_deductions: dto.deductions.otherDeductions,
    net: dto.net,
    note: dto.note,
    bank_name: dto.bank.bankName,
    bank_account_last4: dto.bank.accountLast4,
    run: { period: dto.period, status: slipStatusFromApi(dto.status), finalized_at: dto.finalizedAt, paid_at: dto.paidAt },
  };
}

/**
 * Periode yang punya slip terbit (FINAL/PAID) untuk karyawan login, terbaru dulu.
 * Periode DRAFT tidak dikirim server (slip belum terbit, PRD US-13).
 */
export function useMyPayslipPeriods() {
  const query = useQuery({ queryKey: queryKeys.payslips, queryFn: getMyPayslips, select: selectPeriods });
  return { loading: query.isPending, error: query.error ?? null, rows: query.data ?? [], reload: query.refetch };
}

/** Detail slip satu periode milik sendiri; periodId null = tidak memuat apa pun. */
export function useMyPayslip(periodId) {
  const query = useQuery({
    queryKey: queryKeys.payslip(periodId),
    queryFn: () => getMyPayslip(periodId),
    enabled: !!periodId,
    select: toSlip,
  });
  return { loading: !!periodId && query.isPending, error: query.error ?? null, slip: query.data ?? null };
}

/**
 * Link PDF slip: hasil { status: 'READY', url } atau { status: 'QUEUED', message }
 * (202, PDF masih dibuat worker).
 */
export function usePayslipPdf() {
  return useMutation({ mutationFn: getMyPayslipPdf });
}
