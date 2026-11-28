import { ApiError, api } from './client';

const STORAGE_ERROR = 'File gagal diunggah ke storage. Coba lagi.';

/**
 * Kirim file langsung dari browser ke storage (MinIO/R2) memakai presigned
 * URL dari backend; file tidak lewat server API.
 *
 * Backend saat ini memberi presigned POST (multipart: semua `fields`, lalu
 * `file` paling akhir) yang mengunci Content-Type dan batas ukuran. Presigned
 * PUT juga didukung bila backend mengirim method PUT.
 *
 * Bucket harus mengizinkan CORS dari origin frontend (POST/PUT).
 */
export async function putToStorage(presigned, file) {
  const method = (presigned.method ?? 'POST').toUpperCase();
  let init;
  if (method === 'PUT') {
    init = { method: 'PUT', body: file, headers: { 'Content-Type': file.type } };
  } else {
    const form = new FormData();
    for (const [name, value] of Object.entries(presigned.fields ?? {})) form.append(name, value);
    form.append('file', file);
    init = { method: 'POST', body: form };
  }

  let res;
  try {
    // Tanpa credentials: storage beda origin dan tidak butuh cookie.
    res = await fetch(presigned.url, init);
  } catch (cause) {
    throw new ApiError({ status: 0, message: STORAGE_ERROR, cause });
  }
  if (!res.ok) {
    // Storage membalas XML (S3); kode umum: EntityTooLarge, AccessDenied (URL kedaluwarsa).
    const text = await res.text().catch(() => '');
    const tooLarge = res.status === 400 && /EntityTooLarge/.test(text);
    throw new ApiError({
      status: res.status,
      message: tooLarge ? 'Ukuran file melebihi batas.' : STORAGE_ERROR,
    });
  }
}

/**
 * Alur lengkap: minta presigned URL, unggah file, lalu (opsional) kirim key
 * ke backend. Mengembalikan { key, result } (result = response konfirmasi).
 *
 * @param {File} file
 * @param {{ requestPath: string, confirm?: (key: string) => Promise<unknown> }} options
 */
export async function uploadFile(file, { requestPath, confirm }) {
  const presigned = await api.post(requestPath, { contentType: file.type, size: file.size });
  await putToStorage(presigned, file);
  const result = confirm ? await confirm(presigned.key) : null;
  return { key: presigned.key, result };
}

/** Foto profil sendiri (JPG/PNG, maks 2 MB). Mengembalikan data karyawan terbaru. */
export async function uploadMyPhoto(file) {
  const { result } = await uploadFile(file, {
    requestPath: '/employees/me/photo/upload-url',
    confirm: (key) => api.patch('/employees/me/photo', { key }),
  });
  return result;
}

/**
 * Lampiran pengajuan cuti (JPG/PNG/PDF, maks 2 MB). Key dikirim sebagai
 * `attachmentKey` saat membuat pengajuan (POST /leave-requests/me).
 */
export async function uploadLeaveAttachment(file) {
  const { key } = await uploadFile(file, { requestPath: '/leave-requests/me/attachments/upload-url' });
  return key;
}
