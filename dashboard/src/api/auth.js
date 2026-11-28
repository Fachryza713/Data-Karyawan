import { useMutation } from '@tanstack/react-query';
import { api, clearAccessToken, hasAccessToken, refreshAccessToken, setAccessToken } from './client';
import { genderFromApi } from './employees';

/** Query TanStack yang menyimpan sesi aktif ({ user, profile, error } atau null). */
export const SESSION_QUERY_KEY = ['auth', 'session'];

/** Role dari backend. */
export const ROLES = { HR: 'HR', EMPLOYEE: 'EMPLOYEE' };

/**
 * Gabungan akun (/auth/me) + data karyawan (/employees/me). Field snake_case
 * dipertahankan dari bentuk profil lama supaya komponen tidak perlu diubah;
 * `id` = id karyawan (dulu profiles.id), `userId` = id akun (JWT sub).
 * Akun HR boleh tanpa data karyawan; akun EMPLOYEE tanpa data karyawan = null.
 */
export function toProfile(me, employee) {
  if (!employee && me.role !== ROLES.HR) return null;
  return {
    id: employee?.id ?? null,
    userId: me.id,
    email: me.email,
    role: me.role,
    last_login_at: me.lastLoginAt,
    is_active: employee ? employee.isActive : true,
    full_name: employee?.fullName ?? me.email,
    nip: employee?.nip ?? null,
    phone: employee?.phone ?? null,
    gender: genderFromApi(employee?.gender),
    birth_date: employee?.birthDate ?? null,
    join_date: employee?.joinDate ?? null,
    employment_status: employee?.employmentStatus ?? null,
    photo_url: employee?.photoUrl ?? null,
    position: employee?.position ?? null,
    division: employee?.department ?? null,
    office: employee?.officeLocation ?? null,
    shift: employee?.shift ?? null,
    office_id: employee?.officeLocation?.id ?? null,
    shift_id: employee?.shift?.id ?? null,
    updated_at: employee?.updatedAt ?? null,
    employee: employee ?? null,
  };
}

export const getMe = () => api.get('/auth/me');
export const getMyEmployee = () => api.get('/employees/me');

/** Akun yang sedang login: { user, profile }. */
export async function loadSession() {
  const user = await getMe();
  const employee = user.employee ? await getMyEmployee() : null;
  return { user, profile: toProfile(user, employee), error: null };
}

/**
 * Pulihkan sesi saat aplikasi dimuat: POST /auth/refresh (cookie) lalu
 * /auth/me. null = tidak ada sesi. Jika refresh berhasil tetapi profil gagal
 * dimuat, sesi tetap ada dengan `error` terisi (UI menawarkan muat ulang).
 */
export async function restoreSession() {
  let refreshed = null;
  if (!hasAccessToken()) {
    try {
      refreshed = await refreshAccessToken();
    } catch {
      return null;
    }
    if (!refreshed) return null;
  }
  try {
    return await loadSession();
  } catch (error) {
    if (error?.status === 401) return null;
    return { user: refreshed?.user ?? null, profile: null, error };
  }
}

/** POST /auth/login. Access token disimpan di memori; cookie refresh dipasang server. */
export async function login(email, password) {
  const body = await api.post('/auth/login', { email, password }, { auth: false });
  setAccessToken(body.accessToken);
  return body.user;
}

/** Cabut refresh token perangkat ini. Sesi lokal tetap dihapus walau server gagal. */
export async function logout() {
  try {
    await api.post('/auth/logout', undefined, { auth: false });
  } finally {
    clearAccessToken();
  }
}

/** Selalu 200 dengan pesan yang sama, terdaftar atau tidak. */
export const requestPasswordReset = (email) => api.post('/auth/forgot-password', { email }, { auth: false });

/** Token dari link email (?token=). Semua sesi user dicabut server. */
export const resetPassword = (token, newPassword) => api.post('/auth/reset-password', { token, newPassword }, { auth: false });

export function useRequestPasswordReset() {
  return useMutation({ mutationFn: requestPasswordReset });
}

export function useResetPassword() {
  return useMutation({ mutationFn: ({ token, newPassword }) => resetPassword(token, newPassword) });
}
