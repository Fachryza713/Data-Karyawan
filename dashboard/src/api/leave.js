import { api } from './client';

export const getLeaveTypes = () => api.get('/leave-types');

/** Saldo cuti tahunan saya: { year, quota, used, remaining, pendingDays }. */
export const getMyLeaveBalance = (year) => api.get('/leave-balances/me', { query: { year } });

/** { data, meta }; query: page, limit (maks 100), status, kind. */
export const getMyLeaveRequests = (query) => api.get('/leave-requests/me', { query });

/** body: { kind, leaveTypeId?, startDate, endDate, reason, destination?, attachmentKey? } */
export const submitLeaveRequest = (body) => api.post('/leave-requests/me', body);

export const cancelLeaveRequest = (id) => api.post(`/leave-requests/me/${id}/cancel`);

/** Link presigned lampiran pengajuan saya (5 menit): { url, expiresAt }. */
export const getLeaveAttachmentLink = (id) => api.get(`/leave-requests/me/${id}/attachment`);

/* ── HR: persetujuan ── */

/** Semua karyawan, urut tanggal mulai. { data, meta }; query: page, limit, status, kind, departmentId, from, to. */
export const getLeaveRequests = (query) => api.get('/leave-requests', { query });

/** Detail + lampiran (presigned 5 menit) + saldo cuti karyawan. */
export const getLeaveRequest = (id) => api.get(`/leave-requests/${id}`);

/** 409 = sudah diproses atau saldo cuti tidak cukup; 403 = pengajuan milik sendiri. */
export const approveLeaveRequest = (id, note) => api.post(`/leave-requests/${id}/approve`, note ? { note } : {});
export const rejectLeaveRequest = (id, note) => api.post(`/leave-requests/${id}/reject`, { note });
