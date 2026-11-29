import { API_BASE_URL, api } from './client';

/** { data, meta, unreadCount }; query: page, limit, unread. */
export const getMyNotifications = (query) => api.get('/notifications/me', { query });

/** { count } notifikasi belum dibaca (badge). */
export const getUnreadCount = () => api.get('/notifications/me/unread-count');

export const markNotificationRead = (id) => api.patch(`/notifications/me/${id}/read`);

export const markAllNotificationsRead = () => api.post('/notifications/me/read-all');

/** Token sekali pakai (60 detik) untuk EventSource, yang tidak bisa mengirim header Authorization. */
export const createStreamToken = () => api.post('/notifications/me/stream-token');

/** URL stream SSE: event `ready` { unreadCount }, `notification` (NotificationResponseDto), `ping`. */
export const notificationStreamUrl = (token) => `${API_BASE_URL}/notifications/me/stream?token=${encodeURIComponent(token)}`;
