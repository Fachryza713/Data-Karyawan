import { api } from './client';

/** Gender API (MALE/FEMALE) <-> nilai lama di UI (laki_laki/perempuan). */
const GENDER_FROM_API = { MALE: 'laki_laki', FEMALE: 'perempuan' };
const GENDER_TO_API = { laki_laki: 'MALE', perempuan: 'FEMALE' };
export const genderFromApi = (value) => (value ? (GENDER_FROM_API[value] ?? null) : null);
export const genderToApi = (value) => (value ? (GENDER_TO_API[value] ?? null) : null);

/** PATCH /employees/me: hanya fullName, phone, gender, birthDate. */
export const updateMyProfile = (body) => api.patch('/employees/me', body);

/** Hapus foto profil saya (idempoten). Mengembalikan data karyawan terbaru. */
export const removeMyPhoto = () => api.delete('/employees/me/photo');
