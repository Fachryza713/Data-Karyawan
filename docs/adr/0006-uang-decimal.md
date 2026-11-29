# 0006. Uang memakai Decimal

## Konteks

Payroll menjumlahkan gaji pokok, tunjangan, bonus, dan potongan BPJS berbasis persentase dengan batas upah. `number` JavaScript (floating point biner) tidak bisa menyimpan sebagian besar pecahan desimal secara tepat (`0.1 + 0.2 !== 0.3`), dan selisih kecil terakumulasi di total payroll.

## Keputusan

- Kolom uang `decimal(15,2)`, tarif `decimal(7,4)`, di kode selalu `Prisma.Decimal`. Tidak ada `Float` di skema.
- API menerima dan mengirim uang sebagai **string** (`"8500000.00"`); angka JSON ditolak validator `@IsMoney`/`@IsRate`.
- Pembulatan ke rupiah terdekat (`ROUND_HALF_UP`) sekali per komponen, di `payroll-calculator.ts`.
- Database ikut menjaga konsistensi: CHECK `gross = base_salary + fixed_allowance + bonus` dan `net` = bruto dikurangi semua potongan.
- Spec kalkulator memeriksa sumbernya sendiri tidak memakai `toNumber()`, `Number()`, atau `parseFloat`.

## Alternatif

- **`number` / `Float`**: paling mudah, tetapi tidak tepat.
- **Integer rupiah (atau sen)**: tepat dan cepat, tetapi tarif persen dan pembulatan tetap butuh aritmetika desimal, dan rawan salah satuan.
- **`bigint`**: tepat, tetapi tidak nyaman untuk pecahan tarif.

## Konsekuensi

- Klien harus mengirim dan menampilkan uang sebagai string; frontend memformat untuk tampilan saja.
- Operasi aritmetika lebih verbose (`a.plus(b)`), tetapi hasilnya bisa diuji tepat sampai sen.
