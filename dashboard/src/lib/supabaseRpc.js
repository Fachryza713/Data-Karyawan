import { supabase } from './supabase';

/**
 * Panggil RPC set-returning Supabase dan ambil semua baris (PostgREST membatasi 1000 per respons).
 * Hanya dipakai halaman HR yang belum dipindah ke backend API.
 */
export async function rpcAll(fn, args, pageSize = 1000) {
  const rows = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase.rpc(fn, args).range(from, from + pageSize - 1);
    if (error) return { data: null, error };
    rows.push(...data);
    if (data.length < pageSize) return { data: rows, error: null };
  }
}
