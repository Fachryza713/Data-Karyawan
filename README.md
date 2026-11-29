# HRIS Blue Rose Tech

[![Backend CI](https://github.com/Fachryza713/Data-Karyawan/actions/workflows/backend.yml/badge.svg?branch=master)](https://github.com/Fachryza713/Data-Karyawan/actions/workflows/backend.yml)
[![Dashboard CI](https://github.com/Fachryza713/Data-Karyawan/actions/workflows/dashboard.yml/badge.svg?branch=master)](https://github.com/Fachryza713/Data-Karyawan/actions/workflows/dashboard.yml)

Aplikasi web **Human Resource Information System** dengan dua portal: **Portal Karyawan** untuk absen GPS, cuti, dan slip gaji, serta **Portal HR** untuk data karyawan, approval, payroll, dan evaluasi kinerja. Backend berupa REST API **NestJS + PostgreSQL + Prisma** dengan **Redis/BullMQ** untuk job latar belakang dan storage S3-compatible untuk file; frontend **React + Vite**. Aturan bisnis (jarak GPS, saldo cuti, payroll, KPI) dijalankan dan diuji di server.

> Proyek portofolio magang backend. Semua nama, NIP, nomor rekening, dan nomor BPJS di data demo **fiktif**.

| | |
| --- | --- |
| **Demo** | https://hris-bluerose.vercel.app |
| **Swagger (API docs)** | https://hris-bluerose-api.up.railway.app/docs |
| **Panduan deploy** | [`docs/deploy.md`](docs/deploy.md) |

| Akun demo | Email | Kata sandi | Portal |
| --- | --- | --- | --- |
| HR (Dian Lestari, HR Manager) | `hr@bluerose.test` | `BlueRose#2026` | `/hr` |
| Karyawan (Raditya Pratama, Frontend Developer) | `karyawan@bluerose.test` | `BlueRose#2026` | `/app` |

Data demo berisi 30 karyawan, riwayat absensi dua bulan, pengajuan cuti/WFH/dinas di semua status, payroll bulan lalu (sudah dibayar, dengan PDF slip) dan bulan ini (draft), serta penilaian KPI kuartal berjalan. Semua data dan file direset otomatis setiap hari pukul 03:00 WIB, jadi silakan mencoba apa saja. Email tidak dikirim di demo publik (hanya dicatat di log).

## Screenshot

<!-- Perbarui dengan screenshot dari demo live (data demo terbaru). -->

| Portal Karyawan: beranda | Portal HR: ringkasan |
| --- | --- |
| ![Beranda Portal Karyawan](docs/screenshots/karyawan-beranda.png) | ![Ringkasan Portal HR](docs/screenshots/hr-beranda.png) |

Screenshot halaman lain ada di [`docs/screenshots/`](docs/screenshots/).

## Arsitektur

```mermaid
flowchart LR
  user([Browser<br/>React SPA])

  subgraph vercel[Vercel]
    static[File statis<br/>dashboard/dist]
    rewrite[Rewrite /api/*<br/>tanpa cache]
  end

  subgraph railway[Railway]
    api[API NestJS<br/>/api/v1, /docs, /health<br/>job terjadwal]
    worker[Worker BullMQ<br/>PDF slip, email]
    cron[demo-reset<br/>cron 03:00 WIB]
    pg[(PostgreSQL 16)]
    redis[(Redis 7)]
    bucket[(Storage S3<br/>Railway Bucket)]
  end

  smtp[[SMTP<br/>Mailpit lokal / log di demo]]

  user -->|HTTPS, satu origin| static
  user -->|/api/*, cookie refresh first-party| rewrite
  rewrite -->|proxy| api
  user -->|presigned POST/GET| bucket
  api -->|Prisma| pg
  api -->|rate limit, cache, pub/sub SSE| redis
  api -->|enqueue job| redis
  api -->|presign, cek file| bucket
  redis -->|job| worker
  worker --> pg
  worker -->|upload PDF| bucket
  worker --> smtp
  cron --> pg
  cron --> redis
  cron --> bucket
```

- **Satu origin**: Vercel meneruskan `/api/*` ke API, sehingga cookie refresh token menjadi cookie first-party dan tidak diblokir browser ([ADR 0010](docs/adr/0010-satu-origin-lewat-rewrite.md)).
- **Satu image Docker, tiga proses**: API, worker, dan cron reset demo memakai `backend/Dockerfile` (stage `prod`).
- **Rilis**: CI hijau di `master` → Railway membangun image → pre-deploy `prisma migrate deploy` + seed demo jika database kosong → healthcheck → versi baru aktif. Frontend dipromosikan Vercel setelah Dashboard CI hijau.

## Fitur per role

### Karyawan (`/app`)

- **Login, lupa dan ganti kata sandi**. Karyawan yang login ke portal HR ditolak, dan sebaliknya.
- **Beranda**: status absen hari ini, rekap kehadiran bulan ini, sisa cuti, pengajuan menunggu, slip terakhir, dan manfaat aktif.
- **Absen masuk/pulang berbasis GPS**: jarak ke kantor dihitung server (haversine); di luar radius ditolak kecuali ada izin WFH/dinas yang disetujui. Tepat waktu, terlambat, atau pulang cepat dihitung dari shift dan jam server.
- **Pengajuan** cuti tahunan (memotong kuota), sakit (lampiran), izin khusus, WFH, dan dinas luar; pengajuan yang masih menunggu bisa dibatalkan.
- **Riwayat kehadiran** per bulan.
- **Profil**: ubah data diri dan foto (upload langsung ke storage lewat presigned URL).
- **Gaji dan manfaat**: slip per periode dengan PDF, BPJS Kesehatan, BPJS Ketenagakerjaan, dan asuransi.
- **Notifikasi realtime** (SSE): pengajuan disetujui/ditolak, slip terbit.

### HR (`/hr`)

- **Ringkasan**: karyawan aktif, kehadiran hari ini per status, pengajuan menunggu, status payroll bulan berjalan, progres KPI, dan daftar "perlu tindakan".
- **Data karyawan**: pencarian, filter, pagination; tambah karyawan dengan email undangan; ubah data; riwayat gaji; nonaktifkan dan pulihkan (soft delete).
- **Master data dan pengaturan**: departemen, jabatan, kantor (titik GPS + radius), shift, hari libur, kontak bantuan.
- **Kehadiran dan cuti**: log presensi semua karyawan, ekspor CSV, rekap bulanan, serta approval cuti/izin/WFH/dinas dengan catatan. HR tidak bisa menyetujui pengajuannya sendiri.
- **Penggajian**: payroll bulanan Draft → Final → Dibayar; BPJS karyawan dan perusahaan dihitung otomatis; bonus, PPh 21, dan potongan lain diisi manual; PDF slip dibuat worker; buka kembali periode Final dengan alasan.
- **Evaluasi kinerja**: template KPI per jabatan (total bobot 100%), periode kuartalan, penilaian dengan nilai akhir dan grade. Hanya HR yang bisa melihat KPI.
- **Audit log** perubahan penting (approval, gaji, payroll, data karyawan).

## Tech stack

| Lapisan | Teknologi |
| --- | --- |
| API | NestJS 12 (TypeScript strict, ESM), `class-validator`, Swagger/OpenAPI |
| Database | PostgreSQL 16, Prisma 7 (migrasi SQL, CHECK dan `EXCLUDE` constraint) |
| Auth | JWT access token 15 menit + refresh token opaque berotasi (cookie httpOnly), argon2id, rate limit Redis |
| Job dan realtime | Redis 7, BullMQ (PDF slip pdfkit, email), `@nestjs/schedule`, Server-Sent Events |
| File | Storage S3-compatible (MinIO lokal, Railway Buckets di demo), presigned URL |
| Email | nodemailer (Mailpit lokal; `MAIL_TRANSPORT=log` di demo) |
| Frontend | React 18, Vite 6, Tailwind CSS 3, React Router 6, TanStack Query 5, lucide-react |
| Test | Jest: unit, e2e (mock), integration dan e2e dengan PostgreSQL + Redis asli; coverage minimal 80% untuk logika inti |
| CI/CD | GitHub Actions; Railway (Wait for CI) dan Vercel (Deployment Checks) |
| Lokal | Docker Compose: PostgreSQL, Redis, MinIO, Mailpit, API, worker |
| Hosting | Vercel (frontend), Railway (API, worker, cron, PostgreSQL, Redis, Bucket) |

## Model data

![ERD](docs/erd.svg)

27 tabel di PostgreSQL, didefinisikan di [`backend/prisma/schema.prisma`](backend/prisma/schema.prisma). Penjelasan per tabel ada di PRD bagian 7 ([`PRD — HRIS Blue Rose Tech.md`](PRD%20—%20HRIS%20Blue%20Rose%20Tech.md)). ERD dibuat ulang dengan `npm run erd` di `backend/`.

## Keputusan teknis

Setiap keputusan dicatat di [`docs/adr/`](docs/adr/) dengan format konteks, keputusan, alternatif, dan konsekuensi.

| Keputusan | Ringkasnya |
| --- | --- |
| [NestJS + Prisma](docs/adr/0001-nestjs-prisma.md) | Aturan bisnis sebagai kode TypeScript yang bisa diuji, menggantikan RLS + RPC Supabase. |
| [Access + refresh token](docs/adr/0002-access-refresh-token.md) | Access token pendek di memori; refresh token di cookie httpOnly, dirotasi setiap dipakai; token lama yang dipakai lagi mencabut seluruh sesi. |
| [Jarak GPS di server](docs/adr/0003-jarak-gps-di-server.md) | Browser hanya mengirim koordinat; jarak, radius, dan status keterlambatan dihitung server. |
| [Conditional update saldo cuti](docs/adr/0004-conditional-update-saldo-cuti.md) | `UPDATE ... WHERE used + n <= quota` dan status `PENDING` di kondisi, bukan baca-cek-tulis; aman dari approve bersamaan. |
| [Payroll idempotent + snapshot](docs/adr/0005-payroll-idempotent-snapshot.md) | Advisory lock per periode + upsert per karyawan; slip menyimpan snapshot angka dan tarif sehingga tidak berubah setelah Final. |
| [Uang memakai Decimal](docs/adr/0006-uang-decimal.md) | `decimal(15,2)` dan `Prisma.Decimal`, uang sebagai string di API, CHECK bruto/neto di database. |
| [Slip PDF lewat queue](docs/adr/0007-slip-pdf-lewat-queue.md) | Finalize hanya mengantrekan job; worker membuat PDF dengan retry, status `QUEUED → READY/FAILED`. |
| [Soft delete](docs/adr/0008-soft-delete-karyawan.md) | Karyawan keluar tetap punya riwayat; filter otomatis lewat extension Prisma. |
| [KPI hanya untuk HR](docs/adr/0009-kpi-hanya-hr.md) | Semua endpoint KPI `@Roles(HR)`, diuji otomatis; penilaian menyimpan snapshot indikator. |
| [Satu origin lewat rewrite](docs/adr/0010-satu-origin-lewat-rewrite.md) | Vercel meneruskan `/api/*` supaya cookie refresh first-party. |

## Menjalankan lokal

Prasyarat: Docker Desktop, Node.js 24+, Git.

1. Clone repo, lalu jalankan semua service backend dari root repo:

   ```bash
   docker compose up -d --build
   ```

   PostgreSQL, Redis, MinIO (bucket dibuat otomatis), Mailpit, API (hot reload), dan worker. Tunggu sampai `docker compose ps` menunjukkan `api` healthy.

2. Terapkan migrasi dan isi data dasar (akun demo + 30 karyawan):

   ```bash
   docker compose exec api npx prisma migrate dev
   docker compose exec api npm run db:seed
   ```

   Untuk data demo lengkap seperti di demo publik (absensi, pengajuan, payroll, KPI), jalankan reset demo. **Perintah ini menghapus semua data dan semua file di bucket lokal.**

   ```bash
   docker compose exec -e SEED_DEMO=true api node dist/demo/demo-cli.js reset
   ```

3. Jalankan frontend:

   ```bash
   cd dashboard
   cp .env.example .env    # VITE_API_URL=/api/v1, Vite meneruskan /api ke localhost:3000
   npm ci
   npm run dev
   ```

4. Buka http://localhost:5173 dan login dengan akun demo di atas.

| Service | Alamat |
| --- | --- |
| Frontend (Vite) | http://localhost:5173 |
| API + Swagger | http://localhost:3000/api/v1, http://localhost:3000/docs |
| Bull Board (hanya lokal) | http://localhost:3000/admin/queues (`admin` / `dev-only-queue-dashboard`) |
| MinIO console | http://localhost:9001 (`minioadmin` / `minioadmin`) |
| Mailpit (email lokal) | http://localhost:8025 |

> Absen GPS butuh HTTPS atau `localhost`. Untuk mencoba dari HP, pakai demo online atau tunnel HTTPS.

Detail backend (env, script, konvensi, modul) ada di [`backend/README.md`](backend/README.md).

## Test

Dari folder `backend/`:

```bash
npm run lint && npm run typecheck
npm test                  # unit test
npm run test:cov          # unit test + coverage (gagal jika logika inti < 80%)
npm run test:e2e          # e2e wiring aplikasi utuh, database dan Redis di-mock

# Dengan PostgreSQL dan Redis asli (data di tmpfs):
docker compose --profile test up -d postgres-test redis-test
TEST_DATABASE_URL=postgresql://hris:hris@localhost:5433/hris_test npm run test:int
npm run test:e2e:db       # alur utama + uji keamanan semua route
```

Frontend: `npm run lint` dan `npm run build` di `dashboard/`. Semua dijalankan di GitHub Actions setiap push dan pull request.

## Struktur folder

```text
.
├── .github/workflows/       # backend.yml (lint, test, e2e, image Docker), dashboard.yml (lint, build)
├── .railway/railway.ts      # Infrastructure as Code Railway: API, worker, cron, PostgreSQL, Redis, bucket
├── backend/                 # REST API NestJS
│   ├── prisma/              # schema.prisma, migrasi SQL, seed lokal
│   ├── src/
│   │   ├── modules/         # auth, employees, attendance, leave, payroll, kpi, notifications, dashboard, ...
│   │   ├── demo/            # data demo: seed, riwayat, reset harian, CLI rilis
│   │   ├── main.ts          # proses API
│   │   └── worker.ts        # proses worker BullMQ
│   ├── test/                # e2e, integration, e2e dengan database asli
│   └── Dockerfile           # stage dev (compose) dan prod (deploy)
├── dashboard/               # Frontend React + Vite (Root Directory di Vercel)
│   ├── src/api/             # klien HTTP, auth, upload, endpoint per domain
│   ├── src/components/      # Portal Karyawan dan Portal HR (components/hr)
│   └── vercel.json          # rewrite /api ke Railway, rewrite SPA, header keamanan
├── docs/
│   ├── adr/                 # Architecture Decision Records
│   ├── deploy.md            # langkah deploy dan checklist verifikasi
│   ├── erd.svg              # diagram database
│   └── screenshots/
├── docker-compose.yml       # lingkungan lokal
└── PRD — HRIS Blue Rose Tech.md
```
