import { api } from './client';

/** Absen hari ini + shift, kantor, izin WFH/dinas yang disetujui (karyawan). */
export const getAttendanceToday = () => api.get('/attendances/me/today');

/** Riwayat satu bulan ("YYYY-MM") + ringkasan + jumlah hari kerja sebulan. */
export const getMyAttendanceMonth = (month) => api.get('/attendances/me', { query: { month } });

/** position = { lat, lng, accuracy } dari useGeolocation (tidak pernah diketik user). */
export const clockIn = (position) => api.post('/attendances/me/clock-in', position);
export const clockOut = (position) => api.post('/attendances/me/clock-out', position);

/** Hari libur satu tahun (semua role). */
export const getHolidays = (year) => api.get('/holidays', { query: { year } });
