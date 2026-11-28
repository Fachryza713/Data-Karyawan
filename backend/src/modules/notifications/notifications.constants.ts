/** Channel Redis pub/sub notifikasi baru: semua instance API berlangganan. */
export const NOTIFICATION_CHANNEL = 'hris:notifications';

/** Token SSE sekali pakai di Redis: hris:sse-token:<token> -> userId. */
export const SSE_TOKEN_PREFIX = 'hris:sse-token:';
/** Token SSE berlaku 60 detik (cukup untuk membuka EventSource). */
export const SSE_TOKEN_TTL_SECONDS = 60;
/** 32 byte acak dalam base64url. */
export const SSE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
/** Ping SSE supaya proxy tidak menutup koneksi yang diam. */
export const SSE_HEARTBEAT_MS = 25_000;

/** Path frontend yang dibuka saat notifikasi diklik. */
export const NotificationLinks = {
  hrRequests: '/hr/kehadiran',
  myRequests: '/app/kehadiran',
  myPayslips: '/app/gaji',
} as const;

export const NotificationMessages = {
  notFound: 'Notifikasi tidak ditemukan',
  invalidStreamToken:
    'Token stream tidak valid atau kedaluwarsa. Minta token baru lewat POST /notifications/me/stream-token.',
  streamUnavailable:
    'Stream notifikasi tidak tersedia. Coba lagi beberapa saat.',
} as const;
