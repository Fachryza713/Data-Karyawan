# 0003. Jarak GPS dihitung di server

## Konteks

Karyawan absen masuk/pulang dari browser. Absen di kantor hanya sah dalam radius titik kantor (25–1000 m, diatur HR). Semua yang dihitung di browser bisa diubah pengguna lewat DevTools atau request buatan sendiri.

## Keputusan

- Browser hanya mengirim latitude, longitude, dan akurasi GPS. Server menghitung jarak ke titik kantor dengan rumus haversine (`haversineMeters`), membulatkannya ke meter, lalu membandingkannya dengan radius kantor karyawan.
- Di luar radius ditolak, kecuali karyawan punya izin WFH atau dinas luar yang disetujui untuk tanggal itu (`RemoteWorkPolicy`); mode absen menjadi `WFH`/`BUSINESS_TRIP`.
- Status tepat waktu/terlambat/pulang cepat dan menit terlambat dihitung server dari jam server (WIB) dan shift, bukan dari jam perangkat.
- Koordinat, jarak, dan akurasi disimpan di `attendances` untuk audit HR.

## Alternatif

- **Jarak dihitung di browser**: lebih sederhana, tetapi hasilnya bisa dipalsukan sepenuhnya.
- **Validasi IP kantor**: tidak bekerja untuk WFH/dinas dan rapuh di jaringan seluler.
- **QR code atau beacon di kantor**: lebih kuat, tetapi butuh perangkat fisik dan di luar cakupan V1.

## Konsekuensi

- Data turunan (jarak, status, menit terlambat) konsisten dan tidak bisa diatur pengguna.
- Fake GPS di perangkat tetap tidak bisa dicegah sepenuhnya dari aplikasi web; mitigasinya adalah data audit (koordinat, akurasi) yang bisa ditinjau HR.
- Pengujian memakai `Clock` yang bisa diganti, sehingga skenario jam dan tanggal bisa diuji deterministik.
