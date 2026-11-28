import { useQuery } from '@tanstack/react-query';
import { getMyBenefits } from '../api/payroll';
import { queryKeys } from '../api/queryKeys';

/* BPJS Kesehatan & Ketenagakerjaan selalu di atas, asuransi swasta menyusul. */
const PROVIDER_ORDER = ['BPJS Kesehatan', 'BPJS Ketenagakerjaan'];
const rank = (p) => {
  const i = PROVIDER_ORDER.indexOf(p);
  return i === -1 ? PROVIDER_ORDER.length : i;
};
export const sortBenefits = (rows) =>
  rows.slice().sort((a, b) => rank(a.provider) - rank(b.provider) || a.provider.localeCompare(b.provider, 'id'));

const STATUS_FROM_API = { ACTIVE: 'aktif', INACTIVE: 'nonaktif' };

/** BenefitResponseDto -> bentuk lama: card_no, status 'aktif' | 'nonaktif'. */
export const toBenefitRow = (b) => ({
  id: b.id,
  provider: b.provider,
  program: b.program,
  card_no: b.cardNo,
  class: b.class,
  dependents: b.dependents,
  status: STATUS_FROM_API[b.status] ?? 'nonaktif',
});

const selectBenefits = (rows) => sortBenefits(rows.map(toBenefitRow));

/** Manfaat & asuransi milik karyawan login (GET /benefits/me). */
export function useMyBenefits() {
  const query = useQuery({ queryKey: queryKeys.benefits, queryFn: getMyBenefits, select: selectBenefits });
  const rows = query.data ?? [];
  return {
    loading: query.isPending,
    error: query.error ?? null,
    rows,
    reload: query.refetch,
    activeCount: rows.filter((b) => b.status === 'aktif').length,
  };
}
