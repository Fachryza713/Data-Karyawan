# 0010. Frontend dan API satu origin lewat rewrite Vercel

## Konteks

Frontend di Vercel (`*.vercel.app`) dan API di Railway (`*.up.railway.app`) berada di site yang berbeda. Refresh token dikirim sebagai cookie `httpOnly` (lihat [0002](0002-access-refresh-token.md)). Cookie dari site lain adalah **third-party cookie**: Safari dan Firefox memblokirnya secara default, dan Chrome membatasinya. Akibatnya refresh gagal dan pengguna ter-logout setiap 15 menit.

## Keputusan

Vercel meneruskan `/api/*` ke API di Railway (`rewrites` di `dashboard/vercel.json`), sehingga browser hanya berbicara dengan satu origin: domain frontend.

- Frontend memanggil `/api/v1` (relatif). Cookie refresh dipasang untuk domain frontend, path `/api/v1/auth`, `SameSite=Lax`: cookie first-party.
- Respons API tidak di-cache CDN Vercel (`x-vercel-enable-rewrite-caching: 0`), karena isinya berbeda per pengguna.
- API dipasang `TRUST_PROXY=2` (Vercel + edge Railway) supaya rate limit login dan audit log memakai IP klien dari `X-Forwarded-For`, bukan IP proxy.
- CORS API tetap hanya mengizinkan `FRONTEND_URL`.

## Alternatif

- **Subdomain di domain sendiri** (`app.contoh.com` + `api.contoh.com`): same-site, cookie `SameSite=Lax` tetap jalan, tanpa hop proxy tambahan. Butuh membeli dan mengatur domain sendiri; bisa dipakai nanti tanpa mengubah kode (cukup `FRONTEND_URL`, domain kustom, dan `TRUST_PROXY=1`).
- **Cookie `SameSite=None; Secure` lintas site**: tetap dianggap third-party dan diblokir.
- **Refresh token di `localStorage`**: tidak terkena aturan cookie, tetapi bisa dicuri lewat XSS.

## Konsekuensi

- Tidak perlu domain berbayar; cookie bekerja di semua browser utama.
- Ada satu hop tambahan (Vercel → Railway) per request API.
- Vercel memutus request yang di-proxy setelah 120 detik. Stream notifikasi SSE tersambung ulang otomatis (EventSource) dengan token baru.
- URL API Railway tertulis di `vercel.json` (rewrite tidak membaca env), jadi domain API harus sama dengan `.railway/railway.ts`.
- URL Railway tetap publik untuk Swagger (`/docs`); permintaan langsung ke sana bisa memalsukan `X-Forwarded-For`, risiko yang diterima untuk demo karena data demo direset setiap hari.
