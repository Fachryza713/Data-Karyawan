# 0005. Payroll idempotent dan snapshot slip

## Konteks

HR menjalankan payroll bulanan beberapa kali selama periode masih Draft (misalnya setelah memperbaiki gaji), kadang dengan klik ganda atau dari dua tab. Setelah Final/Dibayar, slip menjadi dokumen resmi: angkanya tidak boleh berubah walau gaji, tarif BPJS, jabatan, atau rekening karyawan berubah kemudian.

## Keputusan

- **Idempotent**: `POST /payroll-periods/:id/run` berjalan dalam satu transaksi interaktif yang diawali `pg_advisory_xact_lock(hashtextextended('payroll-period:<id>'))`. Run kedua menunggu run pertama commit, lalu membaca hasilnya.
- Slip di-upsert per `(period_id, employee_id)` (unique constraint), jadi run berulang tetap satu slip per karyawan dengan angka yang sama. Isian HR (bonus, PPh 21, potongan lain, catatan) dipertahankan; karyawan yang tidak lagi memenuhi syarat dikeluarkan dari draft.
- **Snapshot**: `payroll_items` menyimpan nama, NIP, departemen, jabatan, bank, semua komponen angka, kontribusi perusahaan, dan tarif yang dipakai (`config_snapshot`). Slip Final/Dibayar tidak pernah dihitung ulang dari data sekarang.
- Status `DRAFT → FINAL → PAID`; Final bisa dibuka kembali ke Draft dengan alasan (diaudit), Dibayar final.
- Integration test menjalankan run pertama bersamaan berulang kali; tanpa advisory lock, jumlah slip dibuat/diperbarui tidak konsisten.

## Alternatif

- **Hitung slip saat ditampilkan** dari data gaji sekarang: slip lama ikut berubah saat gaji naik.
- **`SELECT ... FOR UPDATE` baris periode**: juga mengunci, tetapi advisory lock tidak menahan baris yang dibaca endpoint lain.
- **Run sebagai job queue**: menghindari request panjang, tetapi menambah status antara yang tidak diperlukan untuk 30–100 karyawan.

## Konsekuensi

- Data slip terduplikasi dari master data. Itu disengaja: slip adalah catatan historis.
- Koreksi setelah Final dilakukan dengan reopen (Draft) lalu run ulang, bukan mengedit angka slip Final.
- Transaksi run memakai timeout 60 detik; untuk ribuan karyawan perlu dipecah atau dipindah ke job.
