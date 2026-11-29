import { api } from './client';

/** Gender API (MALE/FEMALE) <-> nilai lama di UI (laki_laki/perempuan). */
const GENDER_FROM_API = { MALE: 'laki_laki', FEMALE: 'perempuan' };
const GENDER_TO_API = { laki_laki: 'MALE', perempuan: 'FEMALE' };
export const genderFromApi = (value) => (value ? (GENDER_FROM_API[value] ?? null) : null);
export const genderToApi = (value) => (value ? (GENDER_TO_API[value] ?? null) : null);

/** Status kerja API (PERMANENT/CONTRACT) <-> nilai lama di UI (tetap/kontrak). */
const EMPLOYMENT_FROM_API = { PERMANENT: 'tetap', CONTRACT: 'kontrak' };
const EMPLOYMENT_TO_API = { tetap: 'PERMANENT', kontrak: 'CONTRACT' };
export const employmentFromApi = (value) => (value ? (EMPLOYMENT_FROM_API[value] ?? null) : null);
export const employmentToApi = (value) => (value ? (EMPLOYMENT_TO_API[value] ?? null) : null);

/** PATCH /employees/me: hanya fullName, phone, gender, birthDate. */
export const updateMyProfile = (body) => api.patch('/employees/me', body);

/** Hapus foto profil saya (idempoten). Mengembalikan data karyawan terbaru. */
export const removeMyPhoto = () => api.delete('/employees/me/photo');

/* ── HR: data karyawan ── */

/** { data, meta }; query: page, limit, search, departmentId, positionId, status (active|inactive), sort, order. */
export const listEmployees = (query) => api.get('/employees', { query });
export const getEmployee = (id) => api.get(`/employees/${id}`);
/** Membuat akun + data karyawan dan mengirim email undangan. Response berisi invitationSent. */
export const createEmployee = (body) => api.post('/employees', body);
export const updateEmployee = (id, body) => api.patch(`/employees/${id}`, body);
/** Soft delete: akun tidak bisa login, riwayat tetap tersimpan (204). */
export const deactivateEmployee = (id) => api.delete(`/employees/${id}`);
export const restoreEmployee = (id) => api.post(`/employees/${id}/restore`);

/** Riwayat struktur gaji, terbaru dulu (isCurrent = yang berlaku). Uang berupa string desimal. */
export const getSalaryStructures = (employeeId) => api.get(`/employees/${employeeId}/salary-structures`);
/** body: { baseSalary, fixedAllowance?, bankName, bankAccountLast4, effectiveFrom }. Selalu baris baru. */
export const createSalaryStructure = (employeeId, body) => api.post(`/employees/${employeeId}/salary-structures`, body);

export const getEmployeeBenefits = (employeeId) => api.get(`/employees/${employeeId}/benefits`);
/** body: { provider, program?, cardNo?, class?, dependents?, status? } */
export const createEmployeeBenefit = (employeeId, body) => api.post(`/employees/${employeeId}/benefits`, body);
export const updateEmployeeBenefit = (employeeId, benefitId, body) => api.patch(`/employees/${employeeId}/benefits/${benefitId}`, body);
