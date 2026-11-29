import { useCallback, useEffect, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { isApiError } from '../api/client';
import {
  createStreamToken,
  getMyNotifications,
  getUnreadCount,
  markAllNotificationsRead,
  markNotificationRead,
  notificationStreamUrl,
} from '../api/notifications';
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

/** Data lain yang ikut berubah saat notifikasi tipe tertentu datang. */
const RELATED_QUERIES = {
  LEAVE_REQUEST_SUBMITTED: [queryKeys.hrRequests, queryKeys.hrDashboard],
  LEAVE_REQUEST_REVIEWED: [queryKeys.leave, queryKeys.dashboard, queryKeys.attendance],
  PAYSLIP_READY: [queryKeys.payslips, queryKeys.dashboard],
};

/** Tandai baris dibaca di cache (optimistis). Mengembalikan { page, changed }. */
function markInCache(page, isTarget) {
  if (!page) return { page, changed: 0 };
  const now = new Date().toISOString();
  let changed = 0;
  const data = page.data.map((n) => {
    if (n.readAt || !isTarget(n)) return n;
    changed += 1;
    return { ...n, readAt: now };
  });
  return { page: { ...page, data, unreadCount: Math.max(0, page.unreadCount - changed) }, changed };
}

const RECONNECT_MIN_MS = 1000;
const RECONNECT_MAX_MS = 30_000;

/**
 * Notifikasi realtime lewat SSE (GET /notifications/me/stream?token=). Token sekali pakai
 * diminta setiap kali menyambung, karena EventSource tidak bisa mengirim header Authorization.
 * Koneksi putus = tutup lalu sambung ulang dengan token baru (jeda 1 s, 2 s, 4 s … maks 30 s).
 * Event `ready` menyegarkan jumlah belum dibaca dan daftar (menutup celah selama terputus).
 */
function useNotificationStream(userId) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!userId || typeof EventSource === 'undefined') return undefined;
    let source = null;
    let timer = null;
    let attempt = 0;
    let stopped = false;

    const schedule = () => {
      if (stopped) return;
      const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_MIN_MS * 2 ** attempt);
      attempt += 1;
      timer = setTimeout(connect, delay);
    };

    const onReady = (ev) => {
      attempt = 0;
      try {
        const { unreadCount } = JSON.parse(ev.data);
        queryClient.setQueryData(queryKeys.unreadCount, { count: unreadCount });
      } catch {
        /* data tidak valid: abaikan */
      }
      queryClient.invalidateQueries({ queryKey: queryKeys.notifications, exact: true });
    };

    const onNotification = (ev) => {
      let n;
      try {
        n = JSON.parse(ev.data);
      } catch {
        return;
      }
      queryClient.setQueryData(queryKeys.notifications, (page) => {
        if (!page || page.data.some((x) => x.id === n.id)) return page;
        return { ...page, data: [n, ...page.data].slice(0, PANEL_LIMIT), unreadCount: page.unreadCount + (n.readAt ? 0 : 1) };
      });
      if (!n.readAt) queryClient.setQueryData(queryKeys.unreadCount, (old) => ({ count: (old?.count ?? 0) + 1 }));
      (RELATED_QUERIES[n.type] ?? []).forEach((queryKey) => queryClient.invalidateQueries({ queryKey }));
    };

    async function connect() {
      if (stopped) return;
      let token;
      try {
        ({ token } = await createStreamToken());
      } catch (error) {
        // Sesi habis/ditolak: berhenti (AuthContext mengarahkan ke login). Selain itu coba lagi.
        if (isApiError(error) && (error.status === 401 || error.status === 403)) return;
        schedule();
        return;
      }
      if (stopped) return;
      source = new EventSource(notificationStreamUrl(token));
      source.addEventListener('ready', onReady);
      source.addEventListener('notification', onNotification);
      // EventSource menyambung ulang sendiri dengan URL yang sama, padahal token sudah hangus.
      source.onerror = () => {
        source?.close();
        source = null;
        schedule();
      };
    }

    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      source?.close();
    };
  }, [userId, queryClient]);
}

/**
 * Notifikasi milik user login: 20 terbaru (GET /notifications/me), badge dari
 * GET /notifications/me/unread-count, dan notifikasi baru realtime lewat SSE.
 * `userId` kosong = tidak memuat.
 */
export function useNotifications(userId) {
  const queryClient = useQueryClient();
  const list = useQuery({
    queryKey: queryKeys.notifications,
    queryFn: () => getMyNotifications({ limit: PANEL_LIMIT }),
    enabled: !!userId,
    refetchOnWindowFocus: true,
  });
  const unread = useQuery({
    queryKey: queryKeys.unreadCount,
    queryFn: getUnreadCount,
    enabled: !!userId,
    refetchOnWindowFocus: true,
  });
  useNotificationStream(userId);

  const rows = useMemo(() => (list.data?.data ?? []).map(toRow), [list.data]);

  const update = useCallback(
    async (isTarget, request, { all = false } = {}) => {
      let changed = 0;
      queryClient.setQueryData(queryKeys.notifications, (page) => {
        const res = markInCache(page, isTarget);
        changed = res.changed;
        return res.page;
      });
      queryClient.setQueryData(queryKeys.unreadCount, (old) => (old ? { count: all ? 0 : Math.max(0, old.count - changed) } : old));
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
  const markAllRead = useCallback(() => update(() => true, markAllNotificationsRead, { all: true }), [update]);

  const { refetch: refetchList } = list;
  const { refetch: refetchUnread } = unread;
  const reload = useCallback(() => Promise.all([refetchList(), refetchUnread()]), [refetchList, refetchUnread]);

  return {
    loading: !!userId && list.isPending,
    error: list.error ?? null,
    rows,
    unread: unread.data?.count ?? list.data?.unreadCount ?? 0,
    reload,
    markRead,
    markAllRead,
  };
}
