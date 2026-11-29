# 0004. Conditional update untuk saldo cuti

## Konteks

Cuti tahunan mengurangi kuota (12 hari kerja per tahun). Dua HR bisa menyetujui dua pengajuan karyawan yang sama hampir bersamaan, atau satu pengajuan disetujui dua kali (klik ganda). Pola "baca saldo, cek di aplikasi, tulis saldo" membuat keduanya lolos cek dan saldo terpakai melebihi kuota.

## Keputusan

- Approve berjalan dalam satu transaksi:
  1. Status diubah dengan `UPDATE ... WHERE id = ? AND status = 'PENDING'`. Jika tidak ada baris yang berubah, pengajuan sudah diproses orang lain (409).
  2. Saldo dikurangi dengan satu `UPDATE leave_balances SET used = used + n WHERE ... AND used + n <= quota RETURNING ...`. Jika tidak ada baris, kuota tidak cukup dan transaksi dibatalkan.
- CHECK `used <= quota` di database menjadi pengaman terakhir.
- Pengajuan PENDING/APPROVED satu karyawan tidak boleh tumpang tindih, dijaga constraint `EXCLUDE USING gist` (bukan hanya cek di service).
- Integration test dengan PostgreSQL asli menjalankan approve bersamaan dan sudah diuji mutasi: menghapus syarat `status = 'PENDING'` atau syarat kuota membuat test gagal.

## Alternatif

- **Baca-cek-tulis**: paling mudah dibaca, tetapi race condition.
- **`SELECT ... FOR UPDATE`**: benar, tetapi butuh dua query dan disiplin urutan lock.
- **Isolasi `SERIALIZABLE`**: benar, tetapi harus menangani retry serialization failure di semua pemanggil.
- **Lock Redis**: bergantung pada Redis untuk kebenaran data yang seharusnya dijaga database.

## Konsekuensi

- Kebenaran saldo dijamin database, bukan urutan kode aplikasi.
- Pengajuan PENDING tidak memesan kuota (sisa = quota − used, sesuai PRD); kuota baru dicek saat approve.
- Kedua kegagalan dibalas 409 dengan pesan berbeda ("sudah diproses" dan "kuota tidak cukup"), ditentukan dari conditional update mana yang tidak mengubah baris.
