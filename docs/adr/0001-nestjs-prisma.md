# 0001. Backend NestJS + Prisma + PostgreSQL menggantikan Supabase

## Konteks

Versi pertama HRIS dibangun di Supabase: aturan bisnis (absen, approval, payroll, KPI) ditulis sebagai Postgres function `security definer` dan dilindungi Row Level Security. Cepat untuk demo, tetapi logika server tersebar di SQL, sulit diuji per aturan, dan kurang menunjukkan kemampuan backend. Project ini portofolio untuk magang backend, jadi yang perlu terlihat adalah desain API, otorisasi, transaksi, job latar belakang, dan test.

## Keputusan

Membangun ulang backend sebagai REST API **NestJS 12** (TypeScript strict, ESM) dengan **Prisma 7** di atas **PostgreSQL 16**, plus Redis/BullMQ untuk job dan storage S3-compatible untuk file.

- Satu modul per domain (`auth`, `employees`, `attendance`, `leave`, `payroll`, `kpi`, ...). Aturan bisnis ada di service; aturan murni (`*-rules.ts`, `payroll-calculator.ts`) tanpa I/O supaya mudah diuji.
- Skema di `schema.prisma`; perubahan hanya lewat migrasi. CHECK dan `EXCLUDE` yang belum didukung Prisma Schema ditulis di SQL migrasi (`migrate dev --create-only`).
- Produksi menjalankan `prisma migrate deploy` saat rilis, bukan `migrate dev`.
- Semua endpoint di bawah `/api/v1`, terdokumentasi di Swagger `/docs`, dengan format error seragam.

## Alternatif

- **Tetap di Supabase** (RLS + RPC): paling sedikit kode, tetapi logika tetap di SQL dan uji per aturan sulit.
- **Express polos**: lebih ringan, tetapi DI, guard, pipe validasi, dan dokumentasi OpenAPI harus dirakit sendiri.
- **NestJS + TypeORM / Drizzle**: TypeORM kurang ketat tipenya untuk query kompleks; Drizzle bagus, tetapi tooling migrasi dan ekosistem Prisma lebih matang untuk tim kecil.

## Konsekuensi

- Lebih banyak kode yang harus dirawat, tetapi setiap aturan punya unit test, alur utama punya E2E dengan PostgreSQL + Redis asli, dan race condition punya integration test.
- Nest 12 hanya ESM: import relatif memakai akhiran `.js` dan Jest berjalan dengan `--experimental-vm-modules`.
- Prisma 7 membutuhkan driver adapter (`@prisma/adapter-pg`) dan `prisma.config.ts`; Prisma CLI ikut dependency produksi supaya `migrate deploy` bisa jalan di image `prod`.
- Frontend harus dipindah dari supabase-js ke REST API (selesai di branch `migrate-api`), dan folder `supabase/` dihapus.
