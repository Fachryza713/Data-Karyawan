import { useCallback, useEffect, useState } from 'react';
import { supabase } from './supabase';
import { useAuth } from '../context/AuthContext';

/*
 * Bagian modul HR yang masih memakai Supabase (dipindah dari leave.js saat portal
 * karyawan pindah ke backend API). Diganti saat halaman HR dimigrasi.
 */

/** Pesan error RPC yang aman ditampilkan (pesan server sudah Bahasa Indonesia). */
export function rpcMessage(error, fallback = 'Gagal memproses. Coba lagi.') {
  if (['P0001', 'P0002', '42501', '22023'].includes(error?.code) && error.message) return error.message;
  if (/fetch|network/i.test(error?.message ?? '')) return 'Tidak dapat terhubung ke server. Periksa koneksi internet.';
  return fallback;
}

/**
 * Jumlah pengajuan menunggu yang bisa diproses HR yang login (badge sidebar).
 * Pengajuan milik sendiri tidak dihitung karena review_request menolaknya.
 */
export function usePendingRequestCount() {
  const { profile } = useAuth();
  const [count, setCount] = useState(null);
  const load = useCallback(async () => {
    const { count: n, error } = await supabase
      .from('requests')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'menunggu')
      .neq('employee_id', profile.id);
    if (!error) setCount(n ?? 0);
  }, [profile.id]);
  useEffect(() => {
    load();
  }, [load]);
  return { count, reload: load };
}

/** URL sementara (5 menit) untuk membuka lampiran privat. */
export async function attachmentUrl(path) {
  const { data, error } = await supabase.storage.from('attachments').createSignedUrl(path, 300);
  return error ? null : data.signedUrl;
}
