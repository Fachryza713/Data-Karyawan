import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage } from '../api/client';
import {
  activateKpiPeriod,
  addKpiIndicator,
  closeKpiPeriod,
  createKpiPeriod,
  createKpiTemplate,
  deleteKpiIndicator,
  finalizeKpiReview,
  getKpiPeriodProgress,
  getKpiPeriods,
  getKpiReview,
  getKpiReviews,
  getKpiTemplates,
  saveKpiScores,
  updateKpiIndicator,
  updateKpiPeriod,
  updateKpiTemplate,
} from '../api/kpi';
import { getPositions } from '../api/organization';
import { fetchAllPages } from '../api/pagination';
import { queryKeys } from '../api/queryKeys';

export const PERIOD_STATUS = {
  draft: { label: 'Draft', tone: 'neutral' },
  aktif: { label: 'Aktif', tone: 'success' },
  selesai: { label: 'Selesai', tone: 'accent' },
};

/** Status template satu baris jabatan: belum ada / valid / bobot belum 100. */
export function templateStatus(row) {
  if (!row.template_id || row.indicator_count === 0) return { key: 'none', label: 'Belum ada', tone: 'neutral' };
  if (row.is_valid) return { key: 'valid', label: 'Valid', tone: 'success' };
  return { key: 'invalid', label: 'Bobot belum 100', tone: 'warning' };
}

/** Jabatan yang punya karyawan aktif tetapi template-nya belum valid (penghalang aktivasi periode). */
export const missingTemplates = (positions) => positions.filter((p) => p.active_employees > 0 && !p.is_valid);

/** Rentang tanggal kuartal, "YYYY-MM-DD". */
export function quarterRange(year, quarter) {
  const start = new Date(Date.UTC(year, (quarter - 1) * 3, 1));
  const end = new Date(Date.UTC(year, quarter * 3, 0));
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}

/** Pesan error API yang aman ditampilkan (pesan 4xx dari server sudah Bahasa Indonesia). */
export const kpiError = (error, fallback = 'Gagal memproses. Coba lagi.') => errorMessage(error, fallback);

/* ── Mapping API -> bentuk lama ── */

const PERIOD_FROM_API = { DRAFT: 'draft', ACTIVE: 'aktif', CLOSED: 'selesai' };

/** KpiPeriodResponseDto -> periode bentuk lama (year/quarter dari tanggal mulai). */
export function toKpiPeriod(p) {
  const month = Number(p.startDate.slice(5, 7));
  return {
    id: p.id,
    name: p.name,
    year: Number(p.startDate.slice(0, 4)),
    quarter: Math.floor((month - 1) / 3) + 1,
    start_date: p.startDate,
    end_date: p.endDate,
    deadline: p.deadline,
    status: PERIOD_FROM_API[p.status] ?? p.status,
    activated_at: p.activatedAt,
    closed_at: p.closedAt,
    review_count: p.reviewCount,
  };
}

const toIndicator = (i) => ({
  id: i.id,
  name: i.name,
  description: i.description,
  weight: Number(i.weight),
  target: i.target,
  sort_order: i.order,
});
const byOrder = (a, b) => a.sort_order - b.sort_order;
const byName = (a, b) => a.localeCompare(b, 'id');

const STALE = 60_000;
const activeTemplatesQuery = {
  queryKey: [...queryKeys.kpiTemplates, 'active'],
  queryFn: () => getKpiTemplates({ isActive: true }),
  staleTime: STALE,
};
const positionsQuery = { queryKey: queryKeys.positions, queryFn: getPositions, staleTime: 5 * 60_000 };

/** Gabungkan jabatan (+ jumlah karyawan aktif) dengan template aktifnya. */
function buildPositionRows(positions, templates) {
  const byPosition = new Map((templates ?? []).map((t) => [t.position.id, t]));
  return (positions ?? [])
    .map((p) => {
      const t = byPosition.get(p.id);
      return {
        position_id: p.id,
        position_name: p.name,
        division_name: p.department?.name ?? null,
        active_employees: p.employeeCount,
        template_id: t?.id ?? null,
        indicator_count: t?.indicators.length ?? 0,
        total_weight: t ? Number(t.totalWeight) : 0,
        is_valid: !!t?.isValid,
      };
    })
    .sort((a, b) => byName(a.division_name ?? '', b.division_name ?? '') || byName(a.position_name, b.position_name));
}

/** Semua jabatan + jumlah karyawan aktif + status template (GET /positions + /kpi-templates). */
export function useKpiPositions() {
  const pos = useQuery(positionsQuery);
  const tpl = useQuery(activeTemplatesQuery);
  const rows = useMemo(() => buildPositionRows(pos.data, tpl.data), [pos.data, tpl.data]);
  const { refetch: rp } = pos;
  const { refetch: rt } = tpl;
  const reload = useCallback(() => Promise.all([rp(), rt()]), [rp, rt]);
  return {
    loading: pos.isFetching || tpl.isFetching,
    error: pos.error ?? tpl.error ?? null,
    rows,
    reload,
  };
}

/** Jabatan + template aktif + indikator (urut). */
function buildTemplate(positionId, positions, templates) {
  const p = (positions ?? []).find((x) => x.id === positionId);
  const t = (templates ?? [])[0] ?? null;
  return {
    position: p ? { id: p.id, name: p.name, division: p.department } : null,
    template: t ? { id: t.id, name: t.name, updated_at: t.updatedAt, is_valid: t.isValid, total_weight: Number(t.totalWeight) } : null,
    indicators: t ? t.indicators.map(toIndicator).sort(byOrder) : [],
  };
}

/** Jabatan + template aktifnya + indikator (urut). reload() mengembalikan data yang dimuat. */
export function useKpiTemplate(positionId) {
  const pos = useQuery(positionsQuery);
  const tpl = useQuery({
    queryKey: [...queryKeys.kpiTemplates, 'position', positionId],
    queryFn: () => getKpiTemplates({ positionId, isActive: true }),
  });
  const built = useMemo(() => buildTemplate(positionId, pos.data, tpl.data), [positionId, pos.data, tpl.data]);
  const { refetch: rp } = pos;
  const { refetch: rt } = tpl;
  const reload = useCallback(async () => {
    const [p, t] = await Promise.all([rp(), rt()]);
    return { loading: false, error: p.error ?? t.error ?? null, ...buildTemplate(positionId, p.data, t.data) };
  }, [rp, rt, positionId]);
  return {
    loading: pos.isPending || tpl.isPending,
    error: pos.error ?? tpl.error ?? null,
    ...built,
    reload,
  };
}

/** Indikator template aktif sebuah jabatan (untuk "Salin dari jabatan lain"). */
export async function fetchTemplateIndicators(positionId) {
  try {
    const [t] = await getKpiTemplates({ positionId, isActive: true });
    return { error: null, rows: t ? t.indicators.map(toIndicator).sort(byOrder) : [] };
  } catch (error) {
    return { error, rows: [] };
  }
}

/** Indikator form -> body API (bobot dan skor sebagai string). */
const indicatorBody = (i, order) => ({
  name: i.name.trim(),
  description: i.description.trim() || null,
  weight: String(Number(i.weight)),
  target: i.target.trim() || null,
  order,
});

/**
 * Simpan template satu jabatan. Template baru dibuat sekaligus dengan indikatornya; template
 * yang ada diperbarui per bagian (hapus, ubah, lalu tambah indikator). API belum punya simpan
 * template sekaligus, jadi jika satu langkah gagal sebagian perubahan sudah tersimpan.
 * Hasil: { is_valid, total_weight }.
 */
export function useSaveKpiTemplate(positionId) {
  const queryClient = useQueryClient();
  return useCallback(
    async ({ template, savedIndicators, name, items }) => {
      // Jumlah langkah yang sudah tersimpan; error.partial = true jika gagal di tengah.
      let steps = 0;
      const step = async (promise) => {
        const result = await promise;
        steps += 1;
        return result;
      };
      try {
        if (!template) {
          const created = await createKpiTemplate({
            positionId,
            name: name.trim(),
            isActive: true,
            indicators: items.map((i, idx) => indicatorBody(i, idx + 1)),
          });
          return { is_valid: created.isValid, total_weight: Number(created.totalWeight) };
        }
        const tid = template.id;
        if (name.trim() !== template.name) await step(updateKpiTemplate(tid, { name: name.trim() }));
        const keep = new Set(items.filter((i) => i.id).map((i) => i.id));
        for (const old of savedIndicators) {
          if (!keep.has(old.id)) await step(deleteKpiIndicator(tid, old.id));
        }
        const savedById = new Map(savedIndicators.map((s) => [s.id, s]));
        for (const [idx, item] of items.entries()) {
          if (!item.id) continue;
          const body = indicatorBody(item, idx + 1);
          const old = savedById.get(item.id);
          const changed =
            !old ||
            old.name !== body.name ||
            (old.description ?? null) !== body.description ||
            old.weight !== Number(body.weight) ||
            (old.target ?? null) !== body.target ||
            old.sort_order !== body.order;
          if (changed) await step(updateKpiIndicator(tid, item.id, body));
        }
        for (const [idx, item] of items.entries()) {
          if (!item.id) await step(addKpiIndicator(tid, indicatorBody(item, idx + 1)));
        }
        const [fresh] = await getKpiTemplates({ positionId, isActive: true });
        return { is_valid: !!fresh?.isValid, total_weight: Number(fresh?.totalWeight ?? 0) };
      } catch (error) {
        error.partial = steps > 0;
        throw error;
      } finally {
        await queryClient.invalidateQueries({ queryKey: queryKeys.kpiTemplates });
        queryClient.invalidateQueries({ queryKey: queryKeys.hrDashboard });
      }
    },
    [positionId, queryClient],
  );
}

/* ── Penilaian ── */

/** Status tampilan penilaian. Draft = skor sudah disimpan, belum final. */
export const REVIEW_STATUS = {
  belum: { label: 'Belum dinilai', tone: 'neutral' },
  draft: { label: 'Draft', tone: 'warning' },
  final: { label: 'Final', tone: 'success' },
};

/** reviewer_id kosong berarti HR belum pernah menyimpan skor. */
export const reviewStatusKey = (r) => (r.status === 'final' ? 'final' : r.reviewer_id ? 'draft' : 'belum');

export const GRADE_TONE = { A: 'success', B: 'accent', C: 'warning', D: 'danger' };
export const GRADE_SCALE = [
  { grade: 'A', range: '85–100' },
  { grade: 'B', range: '70–84' },
  { grade: 'C', range: '55–69' },
  { grade: 'D', range: '< 55' },
];

/** Grade dari skor akhir yang sudah dibulatkan (PRD 6.5, sama dengan backend). */
export function gradeOf(score) {
  if (score == null) return null;
  if (score >= 85) return 'A';
  if (score >= 70) return 'B';
  if (score >= 55) return 'C';
  return 'D';
}

/** Teks input skor ("87,5" atau "87.5") -> angka 0–100 maks. 2 desimal; selain itu null. */
export function parseScore(text) {
  const s = String(text ?? '')
    .trim()
    .replace(',', '.');
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return n <= 100 ? n : null;
}

/**
 * Σ skor × bobot / 100 untuk indikator yang skornya terisi, dibulatkan 1 desimal (setengah ke atas,
 * sama dengan backend). Dihitung dalam bilangan bulat agar tidak meleset karena float.
 * Hasil: { score, filled, count, complete }; score null jika belum ada yang terisi.
 */
export function scoreSummary(items) {
  let total = 0;
  let filled = 0;
  items.forEach((it) => {
    if (it.score == null) return;
    total += Math.round(Number(it.score) * 100) * it.weight;
    filled += 1;
  });
  return {
    score: filled ? Math.round(total / 1000) / 10 : null,
    filled,
    count: items.length,
    complete: items.length > 0 && filled === items.length,
  };
}

/** Kontribusi satu indikator ke skor akhir (skor × bobot / 100). */
export const contribution = (score, weight) => (score == null ? null : (Number(score) * weight) / 100);

const scoreFmt = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const rawFmt = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
/** Skor akhir: selalu 1 desimal ("86,5"). */
export const formatScore = (n) => (n == null ? '—' : scoreFmt.format(Number(n)));
/** Skor indikator / kontribusi: tanpa nol berlebih ("92", "87,5", "26,25"). */
export const formatPoints = (n) => (n == null ? '—' : rawFmt.format(Number(n)));

const REVIEW_FROM_API = { DRAFT: 'draft', FINAL: 'final' };

/**
 * KpiReviewSummaryDto / KpiReviewDetailDto -> penilaian bentuk lama. Daftar dari API belum
 * membawa skor per indikator (pratinjau draft), foto, dan status aktif karyawan.
 */
const toReview = (r) => ({
  id: r.id,
  status: REVIEW_FROM_API[r.status] ?? r.status,
  final_score: r.finalScore,
  grade: r.grade,
  note: r.note ?? null,
  reviewer_id: r.reviewer?.id ?? null,
  updated_at: r.updatedAt,
  finalized_at: r.finalizedAt,
  employee: {
    id: r.employee.id,
    full_name: r.employee.fullName,
    nip: r.employee.nip,
    photo_url: null,
    is_active: true,
    division: r.department,
  },
  position: r.position,
  reviewer: r.reviewer ? { full_name: r.reviewer.name } : null,
  scored_count: r.scoredCount,
  indicator_count: r.indicatorCount,
});

/** Semua penilaian satu periode (khusus HR), urut nama karyawan. */
export function useKpiReviews(periodId) {
  const query = useQuery({
    queryKey: queryKeys.kpiReviews(periodId),
    queryFn: () => fetchAllPages(getKpiReviews, { periodId }),
    enabled: !!periodId,
    select: (rows) => rows.map(toReview).sort((a, b) => byName(a.employee.full_name, b.employee.full_name)),
  });
  return { loading: !!periodId && query.isFetching, error: query.error ?? null, rows: query.data ?? [], reload: query.refetch };
}

/** Progres penilaian periode dari server: total, finalized, averageScore, isOverdue. */
export function useKpiPeriodProgress(periodId) {
  const query = useQuery({
    queryKey: queryKeys.kpiProgress(periodId),
    queryFn: () => getKpiPeriodProgress(periodId),
    enabled: !!periodId,
  });
  return { loading: !!periodId && query.isPending, progress: query.data ?? null, reload: query.refetch };
}

/** Penilaian + periodenya (status dan tenggat dari daftar periode). */
function buildReview(dto, periods) {
  if (!dto) return null;
  const period = (periods ?? []).map(toKpiPeriod).find((p) => p.id === dto.period.id) ?? { id: dto.period.id, name: dto.period.name };
  return {
    ...toReview(dto),
    period,
    scores: dto.scores
      .map((s) => ({
        id: s.indicatorId,
        name: s.name,
        description: s.description,
        weight: Number(s.weight),
        target: s.target,
        score: s.score == null ? null : Number(s.score),
        note: s.note,
        sort_order: s.order,
      }))
      .sort(byOrder),
  };
}

/** Satu penilaian + periode, karyawan, dan skor per indikator (khusus HR). reload() mengembalikan data. */
export function useKpiReview(reviewId) {
  const periods = useQuery({ queryKey: queryKeys.kpiPeriods, queryFn: getKpiPeriods });
  const review = useQuery({ queryKey: queryKeys.kpiReview(reviewId), queryFn: () => getKpiReview(reviewId) });
  const notFound = review.error?.status === 404;
  const built = useMemo(() => buildReview(review.data, periods.data), [review.data, periods.data]);
  const { refetch: rp } = periods;
  const { refetch: rr } = review;
  const reload = useCallback(async () => {
    const [p, r] = await Promise.all([rp(), rr()]);
    return { loading: false, error: r.error ?? null, review: buildReview(r.data, p.data) };
  }, [rp, rr]);
  return {
    loading: review.isPending || periods.isPending,
    error: notFound ? null : (review.error ?? periods.error ?? null),
    review: built,
    reload,
  };
}

/** Simpan skor & finalisasi. Fungsi melempar ApiError; daftar dan progres periode dimuat ulang. */
export function useKpiReviewActions(reviewId) {
  const queryClient = useQueryClient();
  return useMemo(() => {
    const refresh = () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: [...queryKeys.kpi, 'reviews'] }),
        queryClient.invalidateQueries({ queryKey: queryKeys.kpiPeriods }),
        queryClient.invalidateQueries({ queryKey: queryKeys.hrDashboard }),
      ]);
    return {
      /** items: [{ id (indicatorId), score: number, note }] */
      async saveScores(items, note) {
        const dto = await saveKpiScores(reviewId, {
          scores: items.map((i) => ({ indicatorId: i.id, score: String(i.score), note: i.note || null })),
          note: note || null,
        });
        queryClient.setQueryData(queryKeys.kpiReview(reviewId), dto);
        refresh();
        return dto;
      },
      async finalize() {
        const dto = await finalizeKpiReview(reviewId);
        queryClient.setQueryData(queryKeys.kpiReview(reviewId), dto);
        refresh();
        return { final_score: dto.finalScore, grade: dto.grade };
      },
    };
  }, [reviewId, queryClient]);
}

/* ── Periode ── */

/** Semua periode KPI, terbaru dulu. */
export function useKpiPeriods() {
  const query = useQuery({
    queryKey: queryKeys.kpiPeriods,
    queryFn: getKpiPeriods,
    select: (rows) => rows.map(toKpiPeriod).sort((a, b) => b.start_date.localeCompare(a.start_date)),
  });
  return { loading: query.isFetching, error: query.error ?? null, rows: query.data ?? [], reload: query.refetch };
}

/**
 * Buat, ubah tenggat, aktifkan, tutup periode. Fungsi melempar ApiError; aktivasi 422
 * membawa details.positions (jabatan tanpa template valid).
 */
export function useKpiPeriodActions() {
  const queryClient = useQueryClient();
  return useMemo(() => {
    const done = async (dto) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.kpi }),
        queryClient.invalidateQueries({ queryKey: queryKeys.hrDashboard }),
      ]);
      return dto;
    };
    return {
      async create(year, quarter, deadline) {
        const { start, end } = quarterRange(year, quarter);
        return toKpiPeriod(await done(await createKpiPeriod({ name: `Q${quarter} ${year}`, startDate: start, endDate: end, deadline })));
      },
      async setDeadline(id, deadline) {
        return toKpiPeriod(await done(await updateKpiPeriod(id, { deadline })));
      },
      async activate(id) {
        return done(await activateKpiPeriod(id));
      },
      async close(id) {
        return done(await closeKpiPeriod(id));
      },
    };
  }, [queryClient]);
}
