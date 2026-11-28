import { api } from './client';

/** Kontak bantuan: 'hr' (dipakai karyawan) atau 'admin' (dipakai HR). */
const CONTACT_PATHS = { hr: '/settings/hr-contact', admin: '/settings/admin-contact' };

/** { email, whatsapp, hours, updatedAt }; 404 = belum diatur. */
export const getContact = (kind) => api.get(CONTACT_PATHS[kind]);

/** Hanya HR. value = { email, whatsapp, hours }. */
export const updateContact = (kind, value) => api.put(CONTACT_PATHS[kind], value);
