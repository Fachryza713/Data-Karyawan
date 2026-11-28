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
