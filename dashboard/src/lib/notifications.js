import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getMyNotifications, markAllNotificationsRead, markNotificationRead } from '../api/notifications';
import { queryKeys } from '../api/queryKeys';

export const PANEL_LIMIT = 20;

const rtf = new Intl.RelativeTimeFormat('id-ID', { numeric: 'auto' });
const dateFmt = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta' });

/** "baru saja" / "5 menit yang lalu" / "kemarin" / "12 Nov 2026" (lebih dari seminggu). */
export function timeAgo(ts, now = Date.now()) {
  const sec = Math.round((Date.parse(ts) - now) / 1000);
  if (sec > -45) return 'baru saja';
  if (sec > -3600) return rtf.format(Math.round(sec / 60), 'minute');
  if (sec > -86_400) return rtf.format(Math.round(sec / 3600), 'hour');
  if (sec > -7 * 86_400) return rtf.format(Math.round(sec / 86_400), 'day');
  return dateFmt.format(new Date(ts));
}

/** Interval muat ulang panel (tanpa realtime; SSE /notifications/me/stream menyusul). */
const POLL_MS = 60_000;

const TYPE_FROM_API = {
  LEAVE_REQUEST_SUBMITTED: 'request_new',
  LEAVE_REQUEST_REVIEWED: 'request_reviewed',
  PAYSLIP_READY: 'payslip_published',
};
const toRow = (n) => ({
  id: n.id,
  type: TYPE_FROM_API[n.type] ?? n.type,
  title: n.title,
  body: n.body,
  link: n.link,
  read_at: n.readAt,
  created_at: n.createdAt,
});

/** Tandai baris dibaca di cache (optimistis) dan kurangi jumlah belum dibaca. */
function markInCache(page, isTarget) {
  if (!page) return page;
  const now = new Date().toISOString();
  let changed = 0;
  const data = page.data.map((n) => {
    if (n.readAt || !isTarget(n)) return n;
    changed += 1;
    return { ...n, readAt: now };
  });
  return { ...page, data, unreadCount: Math.max(0, page.unreadCount - changed) };
}

/**
 * Notifikasi milik user login (GET /notifications/me): 20 terbaru + jumlah belum dibaca.
 * Dimuat ulang tiap menit dan saat tab kembali aktif. `userId` kosong = tidak memuat.
 */
export function useNotifications(userId) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: queryKeys.notifications,
    queryFn: () => getMyNotifications({ limit: PANEL_LIMIT }),
    enabled: !!userId,
    refetchInterval: POLL_MS,
    refetchOnWindowFocus: true,
  });
  const rows = useMemo(() => (query.data?.data ?? []).map(toRow), [query.data]);

  const update = useCallback(
    async (isTarget, request) => {
      queryClient.setQueryData(queryKeys.notifications, (page) => markInCache(page, isTarget));
      try {
        await request();
        return null;
      } catch (error) {
        queryClient.invalidateQueries({ queryKey: queryKeys.notifications });
        return error;
      }
    },
    [queryClient],
  );

  /** Tandai satu notifikasi dibaca (optimistis; gagal = muat ulang). */
  const markRead = useCallback(
    (id) =>
      update(
        (n) => n.id === id,
        () => markNotificationRead(id),
      ),
    [update],
  );

  /** Tandai semua notifikasi milik user dibaca. */
  const markAllRead = useCallback(() => update(() => true, markAllNotificationsRead), [update]);

  return {
    loading: !!userId && query.isPending,
    error: query.error ?? null,
    rows,
    unread: query.data?.unreadCount ?? 0,
    reload: query.refetch,
    markRead,
    markAllRead,
  };
}
