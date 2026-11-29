import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { approveLeaveRequest, getLeaveRequest, getLeaveRequests, rejectLeaveRequest } from '../api/leave';
import { fetchAllPages } from '../api/pagination';
import { queryKeys } from '../api/queryKeys';
import { useAuth } from '../context/AuthContext';
import { toRequestRow, useLeaveTypes } from './leave';

/*
 * Persetujuan pengajuan (cuti, sakit, izin, WFH, dinas) untuk HR lewat /leave-requests.
 */

/** Pesan error RPC Supabase yang aman ditampilkan. Masih dipakai beranda HR (HRHome) yang belum dimigrasi. */
export function rpcMessage(error, fallback = 'Gagal memproses. Coba lagi.') {
  if (['P0001', 'P0002', '42501', '22023'].includes(error?.code) && error.message) return error.message;
  if (/fetch|network/i.test(error?.message ?? '')) return 'Tidak dapat terhubung ke server. Periksa koneksi internet.';
  return fallback;
}

/** Riwayat yang diambil per status (terbaru diproses dulu diurutkan di klien). */
const HISTORY_MAX_PAGES = 10;
const HISTORY_STATUSES = { semua: ['APPROVED', 'REJECTED'], disetujui: ['APPROVED'], ditolak: ['REJECTED'] };
const NO_ROWS = [];

/**
 * HrLeaveRequestResponseDto / LeaveRequestDetailResponseDto -> baris bentuk lama.
 * `deducts` = id jenis cuti -> memotong kuota (dari /leave-types). Pemohon belum
 * membawa foto dan jabatan di API, jadi avatar memakai inisial.
 */
export function toReviewRow(dto, deducts = {}) {
  const row = toRequestRow(dto);
  return {
    ...row,
    employee_id: dto.employee.id,
    leave_type: row.leave_type ? { ...row.leave_type, deducts_quota: !!deducts[row.leave_type.id] } : null,
    employee: {
      full_name: dto.employee.fullName,
      nip: dto.employee.nip,
      photo_url: null,
      division: dto.employee.department,
      position: null,
    },
    reviewer: dto.reviewedBy ? { full_name: dto.reviewedBy.name } : null,
  };
}

/** Peta id jenis cuti -> memotong kuota. */
function useDeductsMap() {
  const types = useLeaveTypes();
  return useMemo(() => Object.fromEntries(types.map((t) => [t.id, t.deducts_quota])), [types]);
}

/**
 * Pengajuan menunggu dari semua karyawan, tanggal mulai terdekat dulu (urutan server).
 * Milik HR yang login tidak ditampilkan: server menolak memproses pengajuan sendiri (403).
 */
export function usePendingRequests() {
  const { profile } = useAuth();
  const deducts = useDeductsMap();
  const query = useQuery({
    queryKey: queryKeys.hrPendingRequests,
    queryFn: () => fetchAllPages(getLeaveRequests, { status: 'PENDING' }),
  });
  const rows = useMemo(
    () => (query.data ?? []).filter((r) => r.employee.id !== profile?.id).map((r) => toReviewRow(r, deducts)),
    [query.data, profile?.id, deducts],
  );
  return { loading: query.isFetching, error: query.error ?? null, rows, reload: query.refetch };
}

/** Jumlah pengajuan menunggu yang bisa diproses HR yang login (badge sidebar). Berbagi cache dengan antrean. */
export function usePendingRequestCount() {
  const { rows, loading, error, reload } = usePendingRequests();
  return { count: loading && rows.length === 0 ? null : error ? null : rows.length, reload };
}

/**
 * Riwayat pengajuan yang sudah diproses, terbaru diproses dulu, dipaginasi di klien.
 * API belum bisa mengurutkan per tanggal proses atau memfilter beberapa status sekaligus,
 * jadi setiap status diambil (maks 1.000 terbaru per status) lalu digabung.
 * status: 'semua' | 'disetujui' | 'ditolak'.
 */
export function useRequestHistory(status, page, perPage, enabled) {
  const deducts = useDeductsMap();
  const query = useQuery({
    queryKey: queryKeys.hrRequestHistory(status),
    queryFn: async () => {
      const lists = await Promise.all(
        HISTORY_STATUSES[status].map((s) => fetchAllPages(getLeaveRequests, { status: s }, { maxPages: HISTORY_MAX_PAGES })),
      );
      return lists.flat().sort((a, b) => (b.reviewedAt ?? '').localeCompare(a.reviewedAt ?? '') || b.createdAt.localeCompare(a.createdAt));
    },
    enabled,
  });
  const all = query.data ?? NO_ROWS;
  const rows = useMemo(
    () => all.slice((page - 1) * perPage, page * perPage).map((r) => toReviewRow(r, deducts)),
    [all, page, perPage, deducts],
  );
  return {
    loading: enabled && query.isFetching,
    error: query.error ?? null,
    rows,
    total: all.length,
    reload: query.refetch,
  };
}

/**
 * Detail pengajuan untuk modal: lampiran (presigned, berlaku 5 menit) dan saldo cuti karyawan.
 * Dimuat ulang setiap modal dibuka supaya link lampiran tidak kedaluwarsa.
 */
export function useRequestDetail(id) {
  const query = useQuery({
    queryKey: queryKeys.hrRequest(id),
    queryFn: () => getLeaveRequest(id),
    staleTime: 0,
    gcTime: 60_000,
  });
  return {
    loading: query.isPending,
    error: query.error ?? null,
    attachmentUrl: query.data?.attachment?.url ?? null,
    balance: query.data?.balance ?? null,
  };
}

/**
 * Setujui / tolak. decision = 'disetujui' | 'ditolak' (catatan wajib untuk tolak).
 * Error 409 (sudah diproses, saldo cuti tidak cukup) membawa pesan server.
 * Setelah selesai antrean, riwayat, badge, dan log presensi dimuat ulang.
 */
export function useReviewRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, decision, note }) => (decision === 'disetujui' ? approveLeaveRequest(id, note) : rejectLeaveRequest(id, note)),
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.hrRequests }),
        queryClient.invalidateQueries({ queryKey: queryKeys.hrAttendance }),
      ]),
  });
}
