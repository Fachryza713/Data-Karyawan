# 0009. KPI hanya untuk HR

## Konteks

PRD 6.5 menetapkan hasil evaluasi kinerja sebagai data internal HR: karyawan tidak melihat skor, grade, maupun catatan, termasuk penilaian miliknya sendiri. Penilaian juga harus stabil walau template KPI jabatan diubah di tengah periode.

## Keputusan

- Semua endpoint KPI (`/kpi-templates`, `/kpi-periods`, `/kpi-reviews`) memakai `@Roles(HR)` di level controller. Tidak ada endpoint `/me` untuk KPI, tidak ada menu Kinerja di Portal Karyawan, dan tidak ada notifikasi saat penilaian difinalkan.
- Uji keamanan E2E membaca semua route dari metadata decorator dan memastikan karyawan mendapat 403 di setiap route `@Roles(HR)`.
- Saat periode diaktifkan, setiap karyawan aktif mendapat satu penilaian dengan snapshot jabatan, departemen, template, dan indikator (nama, bobot, target). Perubahan template sesudahnya tidak mengubah penilaian berjalan.
- Hanya satu periode `ACTIVE` (unique index parsial). Nilai akhir = jumlah(skor × bobot / 100), dibulatkan 1 desimal sekali; grade A/B/C/D dari nilai akhir.

## Alternatif

- **Karyawan melihat hasilnya sendiri**: transparan, tetapi bertentangan dengan PRD dan menambah alur keberatan nilai.
- **Self-assessment**: menambah input karyawan dan alur approval di luar cakupan V1.

## Konsekuensi

- Logika otorisasi sederhana (satu role), dan kebocoran data KPI ke karyawan dicegah di server, bukan hanya disembunyikan di UI.
- Penilaian tidak bisa langsung dipakai karyawan untuk refleksi; HR menyampaikannya di luar sistem.
- Skor KPI tidak otomatis mengubah bonus; HR memakainya sebagai acuan saat mengisi bonus payroll.
