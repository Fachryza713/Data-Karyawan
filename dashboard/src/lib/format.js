/*
 * Formatter dan opsi murni (tanpa akses data), dipakai portal karyawan dan HR.
 * hr.js dan payroll.js meneruskan ekspor ini supaya import lama tetap jalan.
 */

export const GENDER_OPTIONS = [
  { value: 'laki_laki', label: 'Laki-laki' },
  { value: 'perempuan', label: 'Perempuan' },
];

const rupiah = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });
/** Uang dari API berupa string desimal ("8500000.00"); hanya diubah ke angka untuk ditampilkan. */
export const formatRupiah = (n) => (n == null || n === '' ? '—' : rupiah.format(Number(n)));

const dateFmt = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
export const formatDate = (d) => (d ? dateFmt.format(new Date(`${String(d).slice(0, 10)}T00:00:00`)) : '—');

const periodFmt = new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const monthFmt = new Intl.DateTimeFormat('id-ID', { month: 'long', timeZone: 'UTC' });
const periodDate = (period) => new Date(`${period}-01T00:00:00Z`);

/** "2026-11" -> "November 2026". */
export const periodLabel = (period) => (period ? periodFmt.format(periodDate(period)) : '—');
/** "2026-11" -> "November". */
export const periodMonth = (period) => (period ? monthFmt.format(periodDate(period)) : '');
