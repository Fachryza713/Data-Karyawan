import { useMemo } from 'react';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { getHolidays } from '../api/attendance';
import {
  cancelLeaveRequest,
  getLeaveAttachmentLink,
  getLeaveTypes,
  getMyLeaveBalance,
  getMyLeaveRequests,
  submitLeaveRequest,
} from '../api/leave';
import { queryKeys } from '../api/queryKeys';
import { uploadLeaveAttachment } from '../api/upload';
import { countWorkingDays, isoJakarta } from './attendance';

export const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024;
export const ATTACHMENT_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf' };

export const REQUEST_STATUS = {
  menunggu: { label: 'Menunggu', tone: 'warning' },
  disetujui: { label: 'Disetujui', tone: 'success' },
  ditolak: { label: 'Ditolak', tone: 'danger' },
  dibatalkan: { label: 'Dibatalkan', tone: 'neutral' },
};

export const KIND_LABEL = { leave: 'Cuti', wfh: 'WFH', dinas: 'Dinas luar' };

export const currentYear = () => Number(isoJakarta().slice(0, 4));

const dateTimeFmt = new Intl.DateTimeFormat('id-ID', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'Asia/Jakarta',
});
/** "22 Nov 2026 09.12" (WIB) dari timestamptz. */
export const dateTimeJakarta = (ts) => (ts ? dateTimeFmt.format(new Date(ts)) : '—');

/* Nilai API <-> nilai lama yang dipakai komponen. */
const CODE_FROM_API = { ANNUAL: 'tahunan', SICK: 'sakit', SPECIAL: 'izin_khusus' };
const KIND_FROM_API = { LEAVE: 'leave', WFH: 'wfh', BUSINESS_TRIP: 'dinas' };
const KIND_TO_API = { leave: 'LEAVE', wfh: 'WFH', dinas: 'BUSINESS_TRIP' };
const STATUS_FROM_API = { PENDING: 'menunggu', APPROVED: 'disetujui', REJECTED: 'ditolak', CANCELLED: 'dibatalkan' };

const toLeaveType = (t) => ({
  id: t.id,
  code: CODE_FROM_API[t.code] ?? t.code,
  name: t.name,
  annual_quota: t.annualQuota,
  deducts_quota: t.deductsQuota,
  requires_attachment_after_days: t.attachmentRequiredAfterDays,
});
const selectLeaveTypes = (rows) => rows.map(toLeaveType).sort((a, b) => a.name.localeCompare(b.name, 'id'));

/** LeaveRequestResponseDto -> baris "Pengajuan saya" bentuk lama. */
export const toRequestRow = (r) => ({
  id: r.id,
  kind: KIND_FROM_API[r.kind] ?? r.kind,
  leave_type: r.leaveType
    ? { id: r.leaveType.id, code: CODE_FROM_API[r.leaveType.code] ?? r.leaveType.code, name: r.leaveType.name }
    : null,
  start_date: r.startDate,
  end_date: r.endDate,
  working_days: r.workingDays,
  reason: r.reason,
  destination: r.destination,
  has_attachment: r.hasAttachment,
  status: STATUS_FROM_API[r.status] ?? r.status,
  review_note: r.reviewNote,
  reviewed_at: r.reviewedAt,
  created_at: r.createdAt,
});
const selectRequests = (page) => page.data.map(toRequestRow);

/** Jenis cuti (GET /leave-types), urut nama. */
export function useLeaveTypes() {
  const query = useQuery({ queryKey: queryKeys.leaveTypes, queryFn: getLeaveTypes, staleTime: 60 * 60_000, select: selectLeaveTypes });
  return query.data ?? [];
}

/**
 * Saldo cuti tahunan: quota, used, pending (hari cuti tahunan menunggu), remaining, available.
 * Server tidak memesan kuota untuk pengajuan menunggu (dicek saat HR approve), jadi available = remaining.
 * 404 (jenis cuti tahunan belum diatur) = saldo kosong, bukan error.
 */
export function useLeaveBalance(year = currentYear()) {
  const query = useQuery({ queryKey: queryKeys.leaveBalance(year), queryFn: () => getMyLeaveBalance(year) });
  const balance = useMemo(() => {
    const b = query.data;
    return b
      ? { year: b.year, quota: b.quota, used: b.used, pending: b.pendingDays, remaining: b.remaining, available: b.remaining }
      : null;
  }, [query.data]);
  const error = query.error && query.error.status !== 404 ? query.error : null;
  return { loading: query.isPending, error, balance, reload: query.refetch };
}

/** 50 pengajuan terakhir milik user login. */
export function useMyRequests() {
  const query = useQuery({
    queryKey: queryKeys.myRequests,
    queryFn: () => getMyLeaveRequests({ limit: 50 }),
    select: selectRequests,
  });
  return { loading: query.isPending, error: query.error ?? null, rows: query.data ?? [], reload: query.refetch };
}

/** Pengajuan dan pembatalan mengubah saldo, daftar, dan beranda. */
const invalidateLeave = (queryClient) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.leave }),
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard }),
  ]);

/**
 * Kirim pengajuan. Input: { kind: 'leave'|'wfh'|'dinas', leaveTypeId?, startDate, endDate,
 * reason, destination?, file? }. File diunggah dulu lewat presigned URL; error unggah
 * diberi `stage = 'upload'` supaya form bisa menandai field lampiran.
 */
export function useSubmitLeaveRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ kind, leaveTypeId, startDate, endDate, reason, destination, file }) => {
      let attachmentKey;
      if (file) {
        try {
          attachmentKey = await uploadLeaveAttachment(file);
        } catch (error) {
          error.stage = 'upload';
          throw error;
        }
      }
      return submitLeaveRequest({ kind: KIND_TO_API[kind], leaveTypeId, startDate, endDate, reason, destination, attachmentKey });
    },
    onSuccess: () => invalidateLeave(queryClient),
  });
}

/** Batalkan pengajuan saya yang masih menunggu. */
export function useCancelLeaveRequest() {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: cancelLeaveRequest, onSuccess: () => invalidateLeave(queryClient) });
}

/** Buka lampiran pengajuan saya (link berlaku 5 menit). Mengembalikan false jika gagal. */
export async function openLeaveAttachment(requestId) {
  try {
    const { url } = await getLeaveAttachmentLink(requestId);
    window.open(url, '_blank', 'noopener');
    return true;
  } catch {
    return false;
  }
}

/** Maksimal rentang tahun yang dihitung di pratinjau (sisanya dicek server). */
const MAX_PREVIEW_YEARS = 2;

/**
 * Pratinjau jumlah hari kerja start..end (tanpa akhir pekan dan libur dari /holidays).
 * Angka final tetap dihitung server saat pengajuan dikirim.
 */
export function useWorkingDays(start, end) {
  const valid = !!start && !!end && end >= start;
  const first = valid ? Number(start.slice(0, 4)) : 0;
  const last = valid ? Number(end.slice(0, 4)) : -1;
  const years = valid && last - first < MAX_PREVIEW_YEARS ? Array.from({ length: last - first + 1 }, (_, i) => first + i) : [];
  const results = useQueries({
    queries: years.map((year) => ({ queryKey: queryKeys.holidays(year), queryFn: () => getHolidays(year), staleTime: 60 * 60_000 })),
  });
  if (years.length === 0) return { loading: false, days: null };
  if (results.some((r) => r.isPending)) return { loading: true, days: null };
  if (results.some((r) => r.error)) return { loading: false, days: null };
  const holidays = new Set(results.flatMap((r) => r.data.map((h) => h.date)));
  return { loading: false, days: countWorkingDays(start, end, holidays) };
}
