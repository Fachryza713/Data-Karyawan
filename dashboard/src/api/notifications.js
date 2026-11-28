import { api } from './client';

/** { data, meta, unreadCount }; query: page, limit, unread. */
export const getMyNotifications = (query) => api.get('/notifications/me', { query });

export const markNotificationRead = (id) => api.patch(`/notifications/me/${id}/read`);

export const markAllNotificationsRead = () => api.post('/notifications/me/read-all');
