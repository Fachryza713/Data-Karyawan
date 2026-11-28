import { api } from './client';

/** Ringkasan beranda karyawan (absen hari ini, saldo cuti, slip terakhir, dst). */
export const getMyDashboard = () => api.get('/dashboard/me');
