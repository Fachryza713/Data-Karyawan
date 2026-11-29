# 0008. Soft delete karyawan

## Konteks

Karyawan yang keluar tetap punya riwayat absensi, cuti, slip gaji, penilaian KPI, dan audit log yang wajib disimpan. Menghapus baris `employees` akan memutus atau ikut menghapus semua riwayat itu.

## Keputusan

- `employees.deleted_at`: "menghapus" karyawan mengisi kolom ini, menonaktifkan akun (`users.is_active = false`), dan mencabut semua sesi login. HR bisa memulihkan (`restore`).
- Extension Prisma Client otomatis menambahkan `deleted_at IS NULL` ke query `employee` (find, count, update), jadi kode fitur tidak perlu mengingatnya. Melihat karyawan terhapus harus eksplisit (`deletedAt` di `where` atau `INCLUDE_DELETED`).
- Foreign key dari tabel riwayat memakai `ON DELETE RESTRICT`: baris yang masih dirujuk tidak bisa dihapus permanen secara tidak sengaja.
- Index `(department_id, deleted_at)` dan `deleted_at` untuk daftar karyawan aktif.

## Alternatif

- **Hard delete dengan cascade**: riwayat hilang.
- **Tabel arsip**: data terpisah dan harus disalin, rumit untuk relasi.
- **Kolom status saja** (aktif/nonaktif) tanpa filter otomatis: mudah lupa difilter di query baru.

## Konsekuensi

- NIP dan email karyawan yang dihapus tetap terpakai (unique), sehingga tidak bisa langsung dipakai ulang.
- Filter otomatis tidak berlaku untuk relasi bertingkat (misalnya `department.employees`); di sana filter ditulis sendiri dengan `ACTIVE_EMPLOYEE`.
- Laporan historis (slip, rekap absensi) tetap bisa menampilkan karyawan yang sudah keluar.
