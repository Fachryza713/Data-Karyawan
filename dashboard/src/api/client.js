/**
 * Klien HTTP ke backend HRIS (NestJS, prefix /api/v1).
 *
 * - Access token hanya disimpan di memori modul ini (bukan localStorage), jadi
 *   hilang saat tab ditutup. Sesi dipulihkan lewat refresh token di cookie
 *   httpOnly (POST /auth/refresh) yang tidak bisa dibaca JavaScript.
 * - Response 401 memicu satu kali refresh lalu request diulang. Refresh bersifat
 *   single-flight: request lain yang ikut 401 menunggu hasil refresh yang sama.
 *   Backend menganggap refresh token yang dipakai dua kali sebagai token bocor
 *   (semua sesi dicabut), jadi refresh juga diantrikan antar-tab (Web Locks).
 * - Jika refresh gagal, handler dari AuthContext dipanggil (logout + ke /login).
 * - Error backend { statusCode, message, details } menjadi ApiError.
 */

/** Contoh: /api/v1 (dev, lewat proxy Vite) atau https://api.example.com/api/v1. */
export const API_BASE_URL = (import.meta.env.VITE_API_URL || '/api/v1').replace(/\/+$/, '');

const NETWORK_MESSAGE = 'Tidak dapat terhubung ke server. Periksa koneksi Anda.';
const REFRESH_LOCK = 'hris-auth-refresh';

let accessToken = null;
let refreshInFlight = null;
let authFailureHandler = null;

/** Error dari API dengan pesan yang aman ditampilkan ke user. */
export class ApiError extends Error {
  constructor({ status, message, error = null, details = null, requestId = null, path = null, cause }) {
    super(message, cause ? { cause } : undefined);
    this.name = 'ApiError';
    /** HTTP status; 0 = tidak ada response (jaringan putus, server mati). */
    this.status = status;
    this.error = error;
    this.details = details;
    this.requestId = requestId;
    this.path = path;
  }

  get isNetworkError() {
    return this.status === 0;
  }
}

export const isApiError = (value) => value instanceof ApiError;

/**
 * Pesan yang aman ditampilkan: pesan server untuk 4xx (sudah Bahasa
 * Indonesia), pesan jaringan, atau `fallback` untuk 5xx dan error lain.
 */
export function errorMessage(error, fallback = 'Gagal memproses. Coba lagi.') {
  if (!isApiError(error)) return fallback;
  if (error.isNetworkError || (error.status >= 400 && error.status < 500)) return error.message;
  return fallback;
}

export function setAccessToken(token) {
  accessToken = token || null;
}

export function clearAccessToken() {
  accessToken = null;
}

export const hasAccessToken = () => accessToken !== null;

/** Dipanggil saat sesi tidak bisa dipulihkan (refresh token ditolak). */
export function setAuthFailureHandler(handler) {
  authFailureHandler = handler;
}

function buildUrl(path, query) {
  const url = `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
  if (!query) return url;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    params.append(key, String(value));
  }
  const qs = params.toString();
  return qs ? `${url}?${qs}` : url;
}

/** Message backend bisa string atau array (validasi DTO). */
function messageFrom(body, fallback) {
  const message = body?.message;
  if (Array.isArray(message)) return message.join('. ');
  if (typeof message === 'string' && message) return message;
  return fallback;
}

async function readBody(res) {
  if (res.status === 204) return null;
  const type = res.headers.get('content-type') ?? '';
  if (type.includes('application/json')) {
    try {
      return await res.json();
    } catch {
      return null;
    }
  }
  return res;
}

async function toApiError(res) {
  const body = await readBody(res);
  const json = body instanceof Response ? null : body;
  return new ApiError({
    status: res.status,
    message: messageFrom(
      json,
      res.status >= 500 ? 'Terjadi kesalahan di server. Coba lagi beberapa saat lagi.' : `Request gagal (${res.status})`,
    ),
    error: json?.error ?? null,
    details: json?.details ?? null,
    requestId: json?.requestId ?? res.headers.get('x-request-id'),
    path: json?.path ?? null,
  });
}

async function send(path, { method = 'GET', body, query, headers, signal, auth = true } = {}) {
  const init = {
    method,
    credentials: 'include',
    headers: { Accept: 'application/json', ...headers },
    signal,
  };
  if (body !== undefined) {
    if (body instanceof FormData) {
      init.body = body;
    } else {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
  }
  const token = auth ? accessToken : null;
  if (token) init.headers.Authorization = `Bearer ${token}`;

  try {
    return { res: await fetch(buildUrl(path, query), init), token };
  } catch (cause) {
    if (cause?.name === 'AbortError') throw cause;
    throw new ApiError({ status: 0, message: NETWORK_MESSAGE, cause });
  }
}

async function postRefresh() {
  const { res } = await send('/auth/refresh', { method: 'POST', auth: false });
  if (res.ok) {
    const body = await res.json();
    setAccessToken(body.accessToken);
    return body;
  }
  if (res.status === 401 || res.status === 403) {
    clearAccessToken();
    return null;
  }
  throw await toApiError(res);
}

/**
 * Tukar refresh token (cookie) dengan access token baru.
 * Hasil: { accessToken, user } atau null jika sesi tidak valid.
 * Melempar ApiError hanya untuk jaringan/5xx (sesi mungkin masih valid).
 */
export function refreshAccessToken() {
  refreshInFlight ??= (async () => {
    try {
      const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
      // Tab lain yang sedang refresh ditunggu; setelah itu cookie sudah berisi token baru.
      return locks ? await locks.request(REFRESH_LOCK, postRefresh) : await postRefresh();
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

/**
 * Request ke API. Mengembalikan body JSON (null untuk 204, Response untuk
 * file/CSV). Opsi: method, body (objek atau FormData), query, headers, signal,
 * auth (false = tanpa access token dan tanpa refresh otomatis).
 */
export async function apiRequest(path, options = {}) {
  const auth = options.auth ?? true;
  let { res, token } = await send(path, options);

  if (res.status === 401 && auth) {
    // Token sudah diganti request lain selama request ini berjalan: cukup ulangi.
    const renewed = accessToken !== null && accessToken !== token;
    const ok = renewed || (await refreshAccessToken()) !== null;
    if (!ok) {
      authFailureHandler?.();
      throw await toApiError(res);
    }
    ({ res } = await send(path, options));
    if (res.status === 401) {
      clearAccessToken();
      authFailureHandler?.();
    }
  }

  if (!res.ok) throw await toApiError(res);
  return readBody(res);
}

export const api = {
  get: (path, options) => apiRequest(path, { ...options, method: 'GET' }),
  post: (path, body, options) => apiRequest(path, { ...options, method: 'POST', body }),
  put: (path, body, options) => apiRequest(path, { ...options, method: 'PUT', body }),
  patch: (path, body, options) => apiRequest(path, { ...options, method: 'PATCH', body }),
  delete: (path, options) => apiRequest(path, { ...options, method: 'DELETE' }),
};
