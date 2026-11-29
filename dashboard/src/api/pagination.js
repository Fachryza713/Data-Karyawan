/** Batas `limit` per halaman di backend (PaginationQueryDto). */
export const MAX_PAGE_LIMIT = 100;

/**
 * Ambil semua halaman endpoint ber-pagination ({ data, meta }). Dipakai untuk
 * daftar yang difilter/diurutkan di klien (log presensi satu hari, antrean
 * pengajuan). `maxPages` membatasi jumlah request untuk data yang terus tumbuh.
 */
export async function fetchAllPages(fetchPage, query = {}, { maxPages = 20 } = {}) {
  const first = await fetchPage({ ...query, page: 1, limit: MAX_PAGE_LIMIT });
  const totalPages = Math.min(first.meta?.totalPages ?? 1, maxPages);
  if (totalPages <= 1) return first.data;
  const rest = await Promise.all(
    Array.from({ length: totalPages - 1 }, (_, i) => fetchPage({ ...query, page: i + 2, limit: MAX_PAGE_LIMIT })),
  );
  return first.data.concat(...rest.map((p) => p.data));
}
