import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '../api/queryKeys';
import { getContact, updateContact } from '../api/settings';

/*
 * Pengaturan perusahaan lewat backend: GET /settings/hr-contact | /settings/admin-contact
 * (semua user login), PUT oleh HR. Kontak bantuan: { email, whatsapp: '62…', hours }.
 */
export const CONTACT_KEYS = { hr: 'hr_contact', admin: 'admin_contact' };

// Sama dengan CHECK di migrasi 20261124000000_company_settings.sql.
export const CONTACT_EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
export const WHATSAPP_RE = /^62[1-9][0-9]{7,11}$/;
export const HOURS_MAX = 100;

/** "0812-3456 7890" / "+62 812…" -> "628123456789…". Tidak memvalidasi. */
export function normalizeWhatsapp(input) {
  let n = String(input ?? '').replace(/[\s\-().]/g, '');
  if (n.startsWith('+')) n = n.slice(1);
  if (n.startsWith('0')) n = `62${n.slice(1)}`;
  return n;
}

/** "6281234567890" -> "+62 812-3456-7890" (tampilan saja). */
export function formatWhatsapp(n) {
  if (!n) return '';
  const local = String(n).slice(2);
  const parts = [local.slice(0, 3), local.slice(3, 7), local.slice(7)].filter(Boolean);
  return `+62 ${parts.join('-')}`;
}

/** Validasi isian form kontak. Mengembalikan { email?, whatsapp?, hours? }. */
export function validateContact({ email, whatsapp, hours }) {
  const e = {};
  const mail = email.trim();
  if (!mail) e.email = 'Email wajib diisi.';
  else if (mail.length > 254 || !CONTACT_EMAIL_RE.test(mail)) e.email = 'Format email tidak valid. Contoh: hr@perusahaan.co.id.';
  const wa = normalizeWhatsapp(whatsapp);
  if (!wa) e.whatsapp = 'Nomor WhatsApp wajib diisi.';
  else if (!WHATSAPP_RE.test(wa)) e.whatsapp = 'Nomor harus diawali 62 dan berisi 10–14 digit. Contoh: 6281234567890.';
  const h = hours.trim();
  if (!h) e.hours = 'Jam layanan wajib diisi.';
  else if (h.length > HOURS_MAX) e.hours = `Jam layanan maksimal ${HOURS_MAX} karakter.`;
  return e;
}

export const mailtoHref = (email, senderName) =>
  `mailto:${email}?subject=${encodeURIComponent(`[HRIS] Pertanyaan dari ${senderName || 'karyawan'}`)}`;

export const whatsappHref = (number) => `https://wa.me/${number}`;

/** Kontak dianggap lengkap bila lolos format yang sama dengan CHECK di database. */
export const isContactComplete = (c) =>
  !!c && CONTACT_EMAIL_RE.test(c.email ?? '') && WHATSAPP_RE.test(c.whatsapp ?? '') && !!c.hours?.trim();

/** Key lama -> jenis kontak di API. */
const CONTACT_KIND = { [CONTACT_KEYS.hr]: 'hr', [CONTACT_KEYS.admin]: 'admin' };

/** Satu kontak bantuan. value = null jika belum diatur (API 404). */
export function useCompanySetting(key) {
  const query = useQuery({ queryKey: queryKeys.contact(key), queryFn: () => getContact(CONTACT_KIND[key]) });
  const notSet = query.error?.status === 404;
  const contact = query.data;
  return {
    loading: query.isPending,
    error: notSet ? null : (query.error ?? null),
    value: contact ? { email: contact.email, whatsapp: contact.whatsapp, hours: contact.hours } : null,
    updatedAt: contact?.updatedAt ?? null,
    reload: query.refetch,
  };
}

/** Simpan satu kontak (hanya HR). Mengembalikan ApiError atau null. */
export async function saveCompanySetting(key, value) {
  try {
    await updateContact(CONTACT_KIND[key], value);
    return null;
  } catch (error) {
    return error;
  }
}
