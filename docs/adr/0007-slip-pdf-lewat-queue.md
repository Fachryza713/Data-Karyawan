# 0007. PDF slip dibuat lewat queue

## Konteks

Saat payroll difinalkan, setiap karyawan mendapat slip PDF dan notifikasi. Membuat puluhan PDF di dalam request finalize membuat request lambat, rawan timeout, dan satu kegagalan (storage sedang bermasalah) bisa menggagalkan seluruh finalize.

## Keputusan

- Finalize menandai semua slip `QUEUED` di dalam transaksi, lalu setelah commit memasukkan satu job per slip ke queue BullMQ `payslip-pdf` dengan `jobId = itemId` (finalize yang terpanggil dua kali tidak membuat job ganda).
- Proses **worker** terpisah (`dist/worker.js`, image yang sama dengan API) membuat PDF dengan pdfkit, mengunggahnya ke `payslips/<YYYY-MM>/<employeeId>.pdf`, lalu mengubah status ke `READY` dengan syarat `updated_at` belum berubah (slip yang diedit atau periode yang dibuka kembali di tengah proses tidak ditimpa).
- Gagal dicoba lagi 3 kali dengan backoff eksponensial (5, 10, 20 detik); setelah itu `FAILED` dengan alasan, dan HR bisa membuat ulang. Gagal memasukkan job (Redis mati) tidak membatalkan finalize; slip langsung ditandai `FAILED`.
- Setelah `READY`, worker mengantrekan email "slip terbit" (queue `mail`) dan notifikasi in-app.
- Karyawan mengunduh PDF lewat presigned URL berumur 5 menit.

## Alternatif

- **Render sinkron di request finalize**: paling sederhana, tetapi lambat dan rapuh.
- **Render saat diunduh**: tidak ada file tersimpan, tetapi setiap unduhan membebani API dan slip bisa berbeda jika template berubah.
- **Serverless function**: memisahkan beban, tetapi menambah platform dan cold start.

## Konsekuensi

- Butuh Redis dan satu proses worker lagi di production.
- Status slip menjadi eventually consistent (`QUEUED` → `READY`); UI menampilkan statusnya dan HR punya endpoint status serta regenerate.
- Bull Board (`/admin/queues`) membantu debugging di lokal, tetapi dimatikan di production.
