import { api } from './client';

/** Slip yang sudah terbit (FINAL/PAID), terbaru dulu. */
export const getMyPayslips = () => api.get('/payslips/me');

export const getMyPayslip = (periodId) => api.get(`/payslips/me/${periodId}`);

/**
 * PDF slip: { status: 'READY', url, expiresAt } (200) atau
 * { status: 'QUEUED', message } (202, PDF masih dibuat worker).
 */
export const getMyPayslipPdf = (periodId) => api.get(`/payslips/me/${periodId}/pdf`);

/** BPJS dan asuransi saya. */
export const getMyBenefits = () => api.get('/benefits/me');

/* ── HR: payroll ── */

/** Semua periode payroll (terbaru dulu): { id, period, status, itemCount, totalNet, ... }. */
export const getPayrollPeriods = () => api.get('/payroll-periods');

/** Periode + semua slip (items) + total. */
export const getPayrollPeriod = (id) => api.get(`/payroll-periods/${id}`);

/** Buat periode DRAFT kosong ("YYYY-MM"); 409 = sudah ada. */
export const createPayrollPeriod = (period) => api.post('/payroll-periods', { period });

/** Hitung slip dari struktur gaji + tarif BPJS (idempoten, hanya DRAFT). { created, updated, removed, skipped, totals }. */
export const runPayroll = (id) => api.post(`/payroll-periods/${id}/run`);

export const finalizePayroll = (id) => api.post(`/payroll-periods/${id}/finalize`);
export const markPayrollPaid = (id) => api.post(`/payroll-periods/${id}/mark-paid`);
/** FINAL -> DRAFT; alasan wajib (dicatat di audit log). */
export const reopenPayroll = (id, reason) => api.post(`/payroll-periods/${id}/reopen`, { reason });

/** Rekap iuran BPJS bagian perusahaan per karyawan + total. */
export const getEmployerContributions = (id) => api.get(`/payroll-periods/${id}/employer-contributions`);

/** body: { bonus?, pph21?, otherDeductions?, note? } (uang string desimal). Hanya saat DRAFT. */
export const updatePayrollItem = (itemId, body) => api.patch(`/payroll-items/${itemId}`, body);

/** Status PDF slip: { total, counts: { NONE, QUEUED, READY, FAILED }, failed: [...] }. */
export const getPayslipStatus = (id) => api.get(`/payroll-periods/${id}/payslips/status`);

/** Buat ulang PDF slip; scope 'FAILED' (default) atau 'ALL'. 202 { queued }. */
export const regeneratePayslips = (id, scope = 'FAILED') => api.post(`/payroll-periods/${id}/payslips/regenerate`, { scope });
