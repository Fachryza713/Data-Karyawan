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

/** Hanya HR. 409 = tanggal sudah terdaftar. */
export const createHoliday = (date, name) => api.post('/holidays', { date, name });
export const deleteHoliday = (id) => api.delete(`/holidays/${id}`);

/* ── HR: log presensi ── */

/**
 * Log presensi: satu baris per karyawan per tanggal (termasuk yang belum absen, status NOT_YET).
 * query: date | from+to, departmentId, status, search, page, limit. Hasil { data, meta }.
 */
export const getAttendanceLog = (query) => api.get('/attendances', { query });

/** Jumlah karyawan per status pada satu tanggal: { date, isWorkingDay, total, byStatus }. */
export const getAttendanceSummary = (date) => api.get('/attendances/summary', { query: { date } });

/** CSV log presensi (filter sama dengan getAttendanceLog, maks 93 hari). Mengembalikan Response file. */
export const exportAttendanceCsv = (query) => api.get('/attendances/export', { query, headers: { Accept: 'text/csv' } });

/** CSV rekap absensi satu bulan ("YYYY-MM") per karyawan. Mengembalikan Response file. */
export const exportAttendanceRecap = (period) => api.get(`/attendance-recaps/${period}/export`, { headers: { Accept: 'text/csv' } });

/** Hitung ulang rekap satu bulan (sinkron, idempoten). 409 = sedang dihitung proses lain. */
export const rebuildAttendanceRecap = (period) => api.post(`/attendance-recaps/${period}/rebuild`);
