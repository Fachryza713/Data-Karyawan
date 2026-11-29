import { api } from './client';

/** Ringkasan beranda karyawan (absen hari ini, saldo cuti, slip terakhir, dst). */
export const getMyDashboard = () => api.get('/dashboard/me');

/** Beranda HR: karyawan, kehadiran hari ini, pengajuan, payroll, KPI, dan daftar tindakan. */
export const getHrDashboard = () => api.get('/dashboard/hr');
