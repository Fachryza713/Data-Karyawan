# 0002. Access token + refresh token dengan rotasi dan reuse detection

## Konteks

API dipakai SPA di browser. Token yang hidup lama di JavaScript berisiko dicuri lewat XSS, sedangkan token yang terlalu pendek memaksa login berulang. Sesi juga harus bisa dicabut: logout, karyawan dinonaktifkan, atau token dicuri.

## Keputusan

- **Access token** JWT berumur 15 menit, dikirim sebagai `Authorization: Bearer`, disimpan di memori frontend (bukan `localStorage`).
- **Refresh token** opaque 256-bit acak, berumur 7 hari, dikirim sebagai cookie `httpOnly`, `Secure` di production, `SameSite=Lax`, path `/api/v1/auth`. Database hanya menyimpan hash SHA-256-nya (`refresh_tokens.token_hash`).
- **Rotasi**: setiap `POST /auth/refresh` membuat token baru di family yang sama, mencabut token lama, dan mengisi `replaced_by_id`.
- **Reuse detection**: token yang sudah dirotasi tetapi dipakai lagi dianggap dicuri, sehingga seluruh family (satu sesi login) dicabut. Token yang dicabut karena logout hanya ditolak 401.
- Menonaktifkan karyawan mencabut semua sesinya. Login dibatasi 5 percobaan per menit per IP + email (Redis).
- Frontend menjalankan refresh secara single-flight, juga lintas tab dengan `navigator.locks`, supaya dua tab tidak memakai token yang sama dua kali dan memicu reuse detection.

## Alternatif

- **JWT berumur panjang saja**: sederhana, tetapi tidak bisa dicabut sebelum kedaluwarsa.
- **Refresh token JWT (stateless)**: tidak perlu lookup database, tetapi pencabutan dan deteksi reuse tetap butuh state.
- **Session cookie server-side**: aman dan sederhana untuk satu origin, tetapi kurang cocok bila API dipakai klien lain (mobile, Swagger) dengan header Bearer.
- **Refresh token di `localStorage`**: mudah lintas domain, tetapi terbaca oleh XSS.

## Konsekuensi

- Setiap refresh membaca dan menulis database (dalam transaksi), harga yang wajar untuk sesi yang bisa dicabut.
- Cookie refresh butuh frontend dan API di site yang sama (lihat [0010](0010-satu-origin-lewat-rewrite.md)).
- Race dua refresh bersamaan dari klien yang sama harus ditangani frontend; tanpa itu pengguna bisa ter-logout karena dianggap reuse.
- `JWT_REFRESH_SECRET` masih divalidasi env tetapi belum dipakai, karena refresh token tidak berupa JWT.
