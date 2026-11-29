# Deploy demo: Railway + Vercel

| Bagian | Platform | Konfigurasi di repo |
| --- | --- | --- |
| Frontend (`dashboard/`) | Vercel Hobby | `dashboard/vercel.json` |
| API, worker, cron reset demo (`backend/`) | Railway Hobby | `.railway/railway.ts`, `backend/Dockerfile` (stage `prod`) |
| PostgreSQL 16, Redis, Storage Bucket | Railway | `.railway/railway.ts` |
| CI | GitHub Actions | `.github/workflows/backend.yml`, `.github/workflows/dashboard.yml` |

Alur rilis setelah merge ke `master`:

1. GitHub Actions menjalankan **Backend CI** dan/atau **Dashboard CI** sesuai folder yang berubah.
2. **Backend**: Railway menahan deploy (`checkSuites: true` = *Wait for CI*) sampai semua workflow commit itu sukses, lalu membangun image `prod`. Workflow gagal = deploy dilewati.
3. Sebelum versi baru menerima trafik, Railway menjalankan pre-deploy `npm run release`: `prisma migrate deploy`, aturan CORS bucket, dan seed demo jika database kosong. Gagal = versi lama tetap berjalan.
4. Versi baru dianggap sehat setelah `GET /health` membalas 200.
5. **Frontend**: Vercel membangun setiap push, tetapi deployment production baru dipasang ke domain setelah check **Dashboard CI / Lint + build** hijau (Deployment Checks).

Tidak ada secret di repo. Satu-satunya nilai rahasia (`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`) diisi di Railway. URL database, Redis, dan kredensial bucket dirujuk otomatis dari resource Railway.

## Biaya dan batasan

- **Railway Hobby**: US$5/bulan termasuk US$5 pemakaian; kelebihan ditagih per detik. Butuh kartu. Perkiraan API + worker + PostgreSQL + Redis kecil: US$5–10/bulan. Cron hanya ditagih saat berjalan (beberapa detik per hari).
- **SMTP keluar diblokir di Hobby**: demo memakai `MAIL_TRANSPORT=log` (email tidak dikirim; penerima dan subjek tercatat di log worker).
- **Vercel Hobby**: gratis. Request yang di-proxy ke API diputus setelah 120 detik; SSE notifikasi tersambung ulang sendiri.

## 1. Tentukan domain

Domain berikut ditulis di dua file dan harus sama:

| Nilai | Default | File |
| --- | --- | --- |
| Domain API | `hris-bluerose-api.up.railway.app` | `.railway/railway.ts` (`API_DOMAIN`), `dashboard/vercel.json` (tujuan rewrite `/api/:path*`) |
| Domain frontend | `hris-bluerose.vercel.app` | `.railway/railway.ts` (`FRONTEND_URL`) |

Jika salah satu sudah dipakai orang lain, ganti di kedua file dan commit sebelum langkah berikutnya.

## 2. Railway

Prasyarat: akun Railway paket Hobby (kartu), akun GitHub terhubung ke Railway dengan akses ke repo, [Railway CLI](https://docs.railway.com/cli) versi 5.42.1 atau lebih baru.

1. Buat project kosong di dashboard Railway.
2. Isi **Shared Variables** environment `production` (Project Settings → Shared Variables). Masing-masing minimal 32 karakter dan berbeda:

   ```bash
   node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
   ```

   | Shared variable | Isi |
   | --- | --- |
   | `JWT_ACCESS_SECRET` | hasil perintah di atas |
   | `JWT_REFRESH_SECRET` | hasil perintah di atas (jalankan lagi) |

3. Terapkan infrastruktur dari root repo:

   ```bash
   railway login
   railway link            # pilih project dan environment production
   railway config plan     # tinjau: postgres, redis, bucket files, service api, worker, demo-reset
   railway config apply
   ```

4. Buka service **api** → Deployments. Deploy pertama menjalankan pre-deploy `npm run release`. Di log harus ada `migrations have been successfully applied`, `CORS bucket: hanya https://hris-bluerose.vercel.app`, dan `Data demo diisi ulang ... 29 PDF slip diantrekan`. Service **worker** lalu membuat PDF slip.
5. Periksa di dashboard (Settings tiap service):
   - **api** → Networking: domain `hris-bluerose-api.up.railway.app` (port 3000). Jika belum ada (subdomain terpakai), buat domain lain lalu samakan `dashboard/vercel.json`.
   - **api**, **worker**, **demo-reset** → Source: branch `master`, root directory `backend`, **Wait for CI** aktif.
   - **demo-reset** → Cron Schedule `0 20 * * *` (03:00 WIB). Jika kosong, isi manual.
   - Region: pilih yang terdekat (misalnya Singapura) untuk ketiga service dan database supaya dekat dengan bucket `sin`.
6. (Opsional) Ganti password akun demo: isi `SEED_DEMO_PASSWORD` di service api dan demo-reset, lalu perbarui README. Berlaku setelah reset berikutnya.

## 3. Vercel

1. Import repo di Vercel. **Root Directory**: `dashboard`. Framework dan perintah build dibaca dari `vercel.json`.
2. Nama project `hris-bluerose` (domain `hris-bluerose.vercel.app`). Jika berbeda, ubah `FRONTEND_URL` di `.railway/railway.ts` dan jalankan `railway config apply` lagi.
3. Environment Variables: tidak ada yang wajib (`VITE_API_URL` default `/api/v1`). Jangan menaruh secret di variabel `VITE_*`, karena ikut terbaca di browser.
4. Settings → Git: Production Branch `master`.
5. Settings → **Deployment Checks**: tambahkan check `Lint + build` (workflow Dashboard CI) untuk Production.

## 4. GitHub

- Tidak ada secret yang perlu ditambahkan: Railway dan Vercel menarik kode sendiri.
- (Opsional) Branch protection `master` dengan check wajib `Lint, typecheck, unit test + coverage, audit`, `E2E + integration (PostgreSQL, Redis)`, `Docker image (prod)`, dan `Lint + build`.

## 5. Checklist verifikasi setelah live

Ganti `API` dengan `https://hris-bluerose-api.up.railway.app` dan `APP` dengan `https://hris-bluerose.vercel.app`.

**API dan rilis**

- [ ] `curl -s API/health` → 200, `"status":"ok"` (database dan Redis up).
- [ ] `API/docs` membuka Swagger; `POST /api/v1/auth/login` dengan akun demo berhasil dari Swagger.
- [ ] `curl -s -o /dev/null -w "%{http_code}" API/admin/queues` → 404 (Bull Board mati).
- [ ] Log pre-deploy api: migrasi diterapkan dengan `migrate deploy`, CORS bucket, seed demo.
- [ ] `curl -s -I -H "Origin: https://contoh-lain.test" API/api/v1/auth/me` tidak memuat `Access-Control-Allow-Origin`.

**Frontend dan cookie**

- [ ] `APP` terbuka; login `hr@bluerose.test` masuk ke `/hr`, `karyawan@bluerose.test` masuk ke `/app`.
- [ ] DevTools → Application → Cookies: cookie refresh milik domain `APP`, `HttpOnly`, `Secure`, `SameSite=Lax`, path `/api/v1/auth`.
- [ ] Muat ulang halaman setelah login: tetap masuk. Ulangi di Safari dan jendela privat Firefox.
- [ ] Biarkan tab terbuka lebih dari 15 menit lalu klik menu: tetap masuk (refresh berjalan).
- [ ] Header respons `/api/*` di DevTools tidak menunjukkan `x-vercel-cache: HIT`.

**Fitur dengan data demo**

- [ ] Karyawan: beranda menampilkan rekap bulan ini dan sisa cuti; absen masuk hari ini bisa dilakukan (izin lokasi browser), di luar radius ditolak.
- [ ] Karyawan: ganti foto profil berhasil (upload presigned POST ke bucket, CORS benar).
- [ ] Karyawan: slip bulan lalu bisa dibuka sebagai PDF; riwayat pengajuan punya keempat status.
- [ ] HR: ringkasan, daftar 30 karyawan, pengajuan menunggu, payroll bulan lalu Dibayar dan bulan ini Draft, KPI kuartal berjalan.
- [ ] HR menyetujui satu pengajuan → karyawan menerima notifikasi tanpa memuat ulang (SSE).
- [ ] Lupa password → log worker berisi `Email tidak dikirim (MAIL_TRANSPORT=log)`.
- [ ] Salah password 6 kali dari satu perangkat → 429; perangkat di jaringan lain tetap bisa login (`TRUST_PROXY=2` bekerja).

**Otomasi**

- [ ] Esok pagi setelah 03:00 WIB: log demo-reset berisi `Data demo diisi ulang`, perubahan pengunjung kemarin hilang.
- [ ] Push commit kecil ke `master` yang mengubah `backend/`: deployment Railway berstatus menunggu CI, lalu jalan setelah Backend CI hijau.
- [ ] Commit yang hanya mengubah `dashboard/` tidak memicu deploy Railway (watch pattern `/backend/**`).
- [ ] Setelah beberapa hari, cek Usage di Railway untuk perkiraan biaya bulanan.

## Risiko yang diketahui

- Akun demo dipakai bersama. Pengunjung bisa mengganti password akun demo atau mengubah data; semuanya kembali saat reset 03:00 WIB.
- URL Railway publik (untuk Swagger) bisa dipanggil langsung dengan `X-Forwarded-For` palsu untuk menghindari rate limit login. Dapat diterima untuk demo dengan data fiktif yang direset harian.
- Tanggal libur 2026 dari seed; reset di 2027 tidak menambah libur 2027 (hari kerja tetap dihitung tanpa libur nasional).
