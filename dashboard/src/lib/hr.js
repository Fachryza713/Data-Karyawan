import { useCallback, useMemo } from 'react';
import { keepPreviousData, useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { isApiError } from '../api/client';
import {
  createEmployee,
  createEmployeeBenefit,
  createSalaryStructure,
  deactivateEmployee,
  employmentFromApi,
  employmentToApi,
  genderFromApi,
  genderToApi,
  getEmployee,
  getEmployeeBenefits,
  getSalaryStructures,
  listEmployees,
  restoreEmployee,
  updateEmployee,
  updateEmployeeBenefit,
} from '../api/employees';
import {
  createDepartment,
  createPosition,
  deleteDepartment,
  deletePosition,
  getDepartments,
  getOfficeLocations,
  getPositions,
  getShifts,
  updateDepartment,
  updatePosition,
} from '../api/organization';
import { queryKeys } from '../api/queryKeys';
import { toBenefitRow } from './benefits';

export const NIP_RE = /^BRT-\d{4}-\d{4}$/;
export const PAGE_SIZE = 25;

export { GENDER_OPTIONS, formatRupiah, formatDate } from './format';
export const EMPLOYMENT_OPTIONS = [
  { value: 'tetap', label: 'Tetap' },
  { value: 'kontrak', label: 'Kontrak' },
];
export const labelOf = (options, value) => options.find((o) => o.value === value)?.label ?? '—';

/** Tanggal hari ini (YYYY-MM-DD) di zona Asia/Jakarta. */
export const todayWIB = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());

/** Hanya digit, maksimal n karakter. */
export const digitsOnly = (v, n) => v.replace(/\D/g, '').slice(0, n);

const byName = (a, b) => a.name.localeCompare(b.name, 'id');
const MASTER_STALE_MS = 5 * 60_000;

/* ── Mapping API -> bentuk lama (snake_case) yang dipakai komponen ── */

/** EmployeeResponseDto -> baris karyawan bentuk lama. `is_active` = belum di-soft delete dan akun aktif. */
export function toEmployeeRow(dto) {
  return {
    id: dto.id,
    user_id: dto.userId,
    nip: dto.nip,
    full_name: dto.fullName,
    email: dto.email,
    role: dto.role === 'HR' ? 'hr' : 'employee',
    phone: dto.phone,
    gender: genderFromApi(dto.gender) ?? '',
    birth_date: dto.birthDate ?? '',
    join_date: dto.joinDate,
    employment_status: employmentFromApi(dto.employmentStatus) ?? '',
    photo_url: dto.photoUrl,
    is_active: dto.isActive,
    division: dto.department,
    position: dto.position,
    office: dto.officeLocation,
    shift: dto.shift,
    division_id: dto.department?.id ?? '',
    position_id: dto.position?.id ?? '',
    office_id: dto.officeLocation?.id ?? '',
    shift_id: dto.shift?.id ?? '',
  };
}

/** Isian form data karyawan (bentuk lama) -> field CreateEmployeeDto / UpdateEmployeeDto. */
export const toEmployeeBody = (v) => ({
  nip: v.nip.trim().toUpperCase(),
  fullName: v.full_name.trim(),
  gender: genderToApi(v.gender),
  birthDate: v.birth_date || null,
  departmentId: v.division_id,
  positionId: v.position_id,
  officeLocationId: v.office_id,
  shiftId: v.shift_id,
  joinDate: v.join_date,
  employmentStatus: employmentToApi(v.employment_status),
});

const toSalaryRow = (s) => ({
  id: s.id,
  base_salary: s.baseSalary,
  fixed_allowance: s.fixedAllowance,
  bank_name: s.bankName,
  bank_account_last4: s.bankAccountLast4,
  effective_from: s.effectiveFrom,
  created_at: s.createdAt,
  is_current: s.isCurrent,
});

/** Uang dari isian form (digit) -> string desimal untuk API. */
const money = (v) => String(Number(v || 0));

/** Pesan 409 identitas (NIP/email sudah dipakai) -> error per field form, atau null. */
export function identityConflict(error) {
  if (!isApiError(error) || error.status !== 409) return null;
  if (/\bnip\b/i.test(error.message)) return { nip: error.message };
  if (/email/i.test(error.message)) return { email: error.message };
  return null;
}

/* ── Master data ── */

const MASTER_KEYS = [queryKeys.departments, queryKeys.positions, queryKeys.offices, queryKeys.shifts];

/**
 * Master data untuk form & filter: divisi (departemen), jabatan, kantor, shift.
 * Bentuk lama dipertahankan (division_id, start_time, ...) plus jumlah pemakaian dari server.
 */
export function useMasterData() {
  const results = useQueries({
    queries: [
      { queryKey: queryKeys.departments, queryFn: getDepartments, staleTime: MASTER_STALE_MS },
      { queryKey: queryKeys.positions, queryFn: getPositions, staleTime: MASTER_STALE_MS },
      { queryKey: queryKeys.offices, queryFn: getOfficeLocations, staleTime: MASTER_STALE_MS },
      { queryKey: queryKeys.shifts, queryFn: getShifts, staleTime: MASTER_STALE_MS },
    ],
  });
  const [d, p, o, s] = results;

  const data = useMemo(
    () => ({
      divisions: (d.data ?? [])
        .map((x) => ({
          id: x.id,
          name: x.name,
          employee_count: x.employeeCount,
          position_count: x.positionCount,
        }))
        .sort(byName),
      positions: (p.data ?? [])
        .map((x) => ({
          id: x.id,
          name: x.name,
          division_id: x.department.id,
          employee_count: x.employeeCount,
        }))
        .sort(byName),
      offices: (o.data ?? []).map((x) => ({ id: x.id, name: x.name })).sort(byName),
      shifts: (s.data ?? []).map((x) => ({ id: x.id, name: x.name, start_time: x.startTime, end_time: x.endTime })).sort(byName),
    }),
    [d.data, p.data, o.data, s.data],
  );

  const queryClient = useQueryClient();
  const reload = useCallback(
    () => Promise.all(MASTER_KEYS.map((queryKey) => queryClient.refetchQueries({ queryKey, exact: true }))),
    [queryClient],
  );

  return {
    ...data,
    loading: results.some((r) => r.isPending),
    error: results.find((r) => r.error)?.error ?? null,
    reload,
  };
}

/**
 * CRUD divisi (departemen) dan jabatan. Tiap aksi melempar ApiError (409 = nama sudah
 * dipakai atau masih dipakai karyawan); setelah berhasil master data dan daftar karyawan dimuat ulang.
 */
export function useOrganizationActions() {
  const queryClient = useQueryClient();
  return useMemo(() => {
    const refresh = () =>
      Promise.all(
        [queryKeys.departments, queryKeys.positions, queryKeys.hrEmployees].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
      );
    const withRefresh =
      (fn) =>
      async (...args) => {
        const result = await fn(...args);
        await refresh();
        return result;
      };
    return {
      createDivision: withRefresh(createDepartment),
      renameDivision: withRefresh(updateDepartment),
      deleteDivision: withRefresh(deleteDepartment),
      createPosition: withRefresh(createPosition),
      renamePosition: withRefresh((id, name) => updatePosition(id, { name })),
      deletePosition: withRefresh(deletePosition),
    };
  }, [queryClient]);
}

/* ── Validasi NIP / email ── */

/** Cari karyawan aktif dan nonaktif (NIP unik termasuk yang sudah dinonaktifkan). */
const searchAllStatuses = (search, extra = {}) =>
  Promise.all(['active', 'inactive'].map((status) => listEmployees({ search, status, limit: 20, ...extra }))).then((pages) =>
    pages.flatMap((page) => page.data),
  );

/** Saran NIP berikutnya untuk tahun tertentu: BRT-YYYY-(max+1). */
export async function suggestNip(year) {
  const prefix = `BRT-${year}-`;
  const rows = await searchAllStatuses(prefix, { sort: 'nip', order: 'desc' });
  const last = rows
    .map((r) => r.nip)
    .filter((nip) => NIP_RE.test(nip) && nip.startsWith(prefix))
    .reduce((max, nip) => Math.max(max, Number(nip.slice(-4))), 0);
  return `${prefix}${String(last + 1).padStart(4, '0')}`;
}

/**
 * Cek NIP/email sudah dipakai (selain karyawan excludeId). Hanya pratinjau:
 * server tetap menolak duplikat dengan 409 (lihat identityConflict).
 */
export async function checkUnique({ nip, email, excludeId }) {
  const [byNip, byEmail] = await Promise.all([nip ? searchAllStatuses(nip) : [], email ? searchAllStatuses(email) : []]);
  const others = (rows) => rows.filter((r) => r.id !== excludeId);
  return {
    nip: nip && others(byNip).some((r) => r.nip === nip) ? 'NIP sudah dipakai karyawan lain.' : null,
    email: email && others(byEmail).some((r) => r.email.toLowerCase() === email) ? 'Email sudah terdaftar.' : null,
  };
}

/* ── Daftar & detail karyawan ── */

/**
 * Daftar karyawan dari server (pagination, pencarian nama/NIP/email, filter divisi dan status).
 * status: 'aktif' | 'nonaktif'.
 */
export function useEmployees({ q, division, status, page }) {
  const params = {
    search: q || undefined,
    departmentId: division || undefined,
    status: status === 'nonaktif' ? 'inactive' : 'active',
    page,
    limit: PAGE_SIZE,
    sort: 'fullName',
    order: 'asc',
  };
  const query = useQuery({
    queryKey: queryKeys.hrEmployeeList(params),
    queryFn: () => listEmployees(params),
    placeholderData: keepPreviousData,
  });
  const rows = useMemo(() => (query.data?.data ?? []).map(toEmployeeRow), [query.data]);
  return {
    rows,
    count: query.data?.meta.total ?? 0,
    loading: query.isFetching && (query.isPending || query.isPlaceholderData),
    error: query.error ?? null,
    reload: query.refetch,
  };
}

const BPJS_KES = 'BPJS Kesehatan';
const BPJS_TK = 'BPJS Ketenagakerjaan';
const BPJS_PROGRAM = { [BPJS_KES]: 'JKN', [BPJS_TK]: 'JHT, JKK, JKM, JP' };

/**
 * Detail satu karyawan untuk HR: profil, riwayat gaji (terbaru dulu), manfaat.
 * profile null + error null = tidak ditemukan (404). bpjs = nomor kartu BPJS dari data manfaat.
 */
export function useEmployee(id) {
  const [p, s, b] = useQueries({
    queries: [
      { queryKey: queryKeys.hrEmployee(id), queryFn: () => getEmployee(id) },
      { queryKey: queryKeys.hrSalaries(id), queryFn: () => getSalaryStructures(id) },
      { queryKey: queryKeys.hrBenefits(id), queryFn: () => getEmployeeBenefits(id) },
    ],
  });
  const notFound = p.error?.status === 404;
  const profile = useMemo(() => (p.data ? toEmployeeRow(p.data) : null), [p.data]);
  const salaries = useMemo(() => (s.data ?? []).map(toSalaryRow), [s.data]);
  const benefits = useMemo(() => (b.data ?? []).map(toBenefitRow).sort((x, y) => x.provider.localeCompare(y.provider, 'id')), [b.data]);
  const bpjs = useMemo(
    () => ({
      kes: benefits.find((x) => x.provider === BPJS_KES)?.card_no ?? null,
      tk: benefits.find((x) => x.provider === BPJS_TK)?.card_no ?? null,
    }),
    [benefits],
  );

  const { refetch: rp } = p;
  const { refetch: rs } = s;
  const { refetch: rb } = b;
  const reload = useCallback(() => Promise.all([rp(), rs(), rb()]), [rp, rs, rb]);

  return {
    loading: p.isPending || (!notFound && (s.isPending || b.isPending)),
    error: notFound ? null : (p.error ?? s.error ?? b.error ?? null),
    profile,
    salaries,
    benefits,
    bpjs,
    reload,
  };
}

/** Isi atau perbarui nomor kartu BPJS di data manfaat (dibuat jika belum ada). */
async function syncBpjsCards(employeeId, cards, existing = []) {
  const tasks = Object.entries(cards).map(([provider, cardNo]) => {
    const current = existing.find((b) => b.provider === provider);
    const value = cardNo || null;
    if (current) {
      return (current.cardNo ?? null) === value ? null : updateEmployeeBenefit(employeeId, current.id, { cardNo: value });
    }
    return value ? createEmployeeBenefit(employeeId, { provider, program: BPJS_PROGRAM[provider], cardNo: value, status: 'ACTIVE' }) : null;
  });
  await Promise.all(tasks.filter(Boolean));
}

const salaryBody = (v, effectiveFrom) => ({
  baseSalary: money(v.base_salary),
  fixedAllowance: money(v.fixed_allowance),
  bankName: v.bank_name.trim(),
  bankAccountLast4: v.bank_account_last4,
  effectiveFrom,
});

/**
 * Tambah karyawan: POST /employees (akun + undangan), lalu struktur gaji awal (berlaku
 * sejak tanggal masuk) dan nomor BPJS. API belum menyimpan ketiganya dalam satu transaksi:
 * jika langkah lanjutan gagal, karyawan tetap tersimpan dan `incomplete` berisi bagian yang gagal.
 * Hasil: { id, email, invitationSent, incomplete: string[] }.
 */
export function useCreateEmployee() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (values) => {
      const email = values.email.trim().toLowerCase();
      const created = await createEmployee({ ...toEmployeeBody(values), email });
      const incomplete = [];
      try {
        await createSalaryStructure(created.id, salaryBody(values, values.join_date));
      } catch {
        incomplete.push('gaji & rekening');
      }
      try {
        await syncBpjsCards(created.id, { [BPJS_KES]: values.bpjs_kes_no, [BPJS_TK]: values.bpjs_tk_no });
      } catch {
        incomplete.push('nomor BPJS');
      }
      return { id: created.id, email, invitationSent: created.invitationSent, incomplete };
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.hrEmployees }),
  });
}

/** Simpan perubahan data karyawan (organisasi ikut). Email tidak diubah dari form ini. */
export function useUpdateEmployee(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (values) => updateEmployee(id, toEmployeeBody(values)),
    onSuccess: (dto) => {
      queryClient.setQueryData(queryKeys.hrEmployee(id), dto);
      queryClient.invalidateQueries({ queryKey: queryKeys.hrEmployees });
    },
  });
}

/** Ubah gaji & rekening (selalu baris riwayat baru) dan nomor BPJS di data manfaat. */
export function useChangeSalary(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (values) => {
      await createSalaryStructure(id, salaryBody(values, values.effective_from));
      const existing = queryClient.getQueryData(queryKeys.hrBenefits(id)) ?? [];
      await syncBpjsCards(id, { [BPJS_KES]: values.bpjs_kes_no, [BPJS_TK]: values.bpjs_tk_no }, existing);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.hrEmployee(id) }),
  });
}

/** Nonaktifkan (soft delete) atau pulihkan karyawan. */
export function useSetEmployeeActive(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (active) => (active ? restoreEmployee(id) : deactivateEmployee(id)),
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.hrEmployee(id) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.hrEmployees }),
        // Jumlah pemakaian master data ikut berubah.
        queryClient.invalidateQueries({ queryKey: queryKeys.departments }),
        queryClient.invalidateQueries({ queryKey: queryKeys.positions }),
        queryClient.invalidateQueries({ queryKey: queryKeys.offices }),
        queryClient.invalidateQueries({ queryKey: queryKeys.shifts }),
      ]),
  });
}
