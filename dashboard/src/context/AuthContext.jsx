import React, { createContext, useCallback, useContext, useEffect, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { setAuthFailureHandler } from '../api/client';
import { ROLES, SESSION_QUERY_KEY, loadSession, login, logout, restoreSession } from '../api/auth';

const AuthContext = createContext(null);

/** Halaman awal sesuai role backend ('HR' | 'EMPLOYEE'). */
export const roleHome = (role) => (role === ROLES.HR ? '/hr' : '/app');

/** "Jabatan · Departemen" dari profil, untuk header. */
export const profileSubtitle = (profile) => [profile?.position?.name, profile?.division?.name].filter(Boolean).join(' · ');

/** Ubah error API jadi kode yang aman ditampilkan (tidak membocorkan apakah email terdaftar). */
function authErrorCode(error) {
  if (!error) return null;
  if (error.status === 429) return 'rate_limit';
  if (error.status === 403) return 'inactive';
  if (!error.status || error.status >= 500) return 'network';
  return 'invalid';
}

export function AuthProvider({ children }) {
  const queryClient = useQueryClient();

  // Sekali per pemuatan halaman: refresh (cookie httpOnly) lalu /auth/me.
  const sessionQuery = useQuery({
    queryKey: SESSION_QUERY_KEY,
    queryFn: restoreSession,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  });

  /** Ganti sesi dan buang semua data milik sesi sebelumnya dari cache. */
  const replaceSession = useCallback(
    (next) => {
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== SESSION_QUERY_KEY[0] });
      queryClient.setQueryData(SESSION_QUERY_KEY, next);
    },
    [queryClient],
  );

  // Refresh token ditolak di tengah sesi: anggap logout; ProtectedRoute mengarahkan ke /login.
  useEffect(() => {
    setAuthFailureHandler(() => replaceSession(null));
    return () => setAuthFailureHandler(null);
  }, [replaceSession]);

  const session = sessionQuery.data ?? null;
  const ready = !sessionQuery.isPending;

  /**
   * Login email + password. Mengembalikan { profile } atau { error: kode }.
   * Kode: invalid | rate_limit | network | no_profile | inactive.
   */
  const signIn = useCallback(
    async (email, password) => {
      try {
        await login(email, password);
      } catch (error) {
        return { error: authErrorCode(error) };
      }
      let next;
      try {
        next = await loadSession();
      } catch {
        await logout().catch(() => {});
        return { error: 'network' };
      }
      if (!next.profile) {
        await logout().catch(() => {});
        return { error: 'no_profile' };
      }
      replaceSession(next);
      return { profile: next.profile };
    },
    [replaceSession],
  );

  const signOut = useCallback(async () => {
    // Kalau server gagal dihubungi, sesi lokal tetap dihapus supaya user benar-benar keluar.
    await logout().catch(() => {});
    replaceSession(null);
  }, [replaceSession]);

  const refreshProfile = useCallback(async () => {
    const next = await loadSession();
    queryClient.setQueryData(SESSION_QUERY_KEY, next);
    return next.profile;
  }, [queryClient]);

  const value = useMemo(
    () => ({
      // Bentuk lama dipertahankan: `session` truthy = sudah login.
      session: session ? { user: session.user } : null,
      user: session?.user ?? null,
      profile: session?.profile ?? null,
      profileError: session?.error ?? null,
      loading: !ready,
      initializing: !ready,
      signIn,
      signOut,
      refreshProfile,
    }),
    [session, ready, signIn, signOut, refreshProfile],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth harus dipakai di dalam <AuthProvider>.');
  return ctx;
}
