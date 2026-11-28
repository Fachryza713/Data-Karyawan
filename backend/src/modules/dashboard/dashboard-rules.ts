import { PayrollPeriodStatus } from '../../generated/prisma/enums.js';
import { formatPeriodLabel } from '../payroll/payslip-pdf.renderer.js';

/** Cache /dashboard/hr: data di hris:dashboard:hr:v<versi>, versi naik saat invalidasi. */
export const HR_DASHBOARD_CACHE_TTL_SECONDS = 60;
export const HR_DASHBOARD_VERSION_KEY = 'hris:dashboard:hr:version';
export const hrDashboardDataKey = (version: string) =>
  `hris:dashboard:hr:v${version}`;

/** Pengajuan pending yang ditampilkan satu per satu di "perlu tindakan". */
export const MAX_PENDING_ACTIONS = 10;

export const ActionTypes = {
  payslipPdfFailed: 'PAYSLIP_PDF_FAILED',
  leaveRequest: 'LEAVE_REQUEST',
  kpiReviews: 'KPI_REVIEWS',
  payroll: 'PAYROLL',
} as const;

export type ActionType = (typeof ActionTypes)[keyof typeof ActionTypes];

/** Urutan tampil jika tenggatnya sama. */
const TYPE_ORDER: Record<ActionType, number> = {
  PAYSLIP_PDF_FAILED: 0,
  LEAVE_REQUEST: 1,
  KPI_REVIEWS: 2,
  PAYROLL: 3,
};

export type ActionItem = {
  type: ActionType;
  title: string;
  /** Jumlah hal yang perlu ditangani di item ini. */
  count: number;
  /** "YYYY-MM-DD" (WIB). */
  deadline: string;
  /** Tenggat sudah lewat. */
  overdue: boolean;
  /** Id terkait (pengajuan, periode payroll/KPI), jika ada. */
  refId: string | null;
  link: string;
};

export type ActionInput = {
  today: string;
  pendingRequests: {
    id: string;
    employeeName: string;
    label: string;
    startDate: string;
  }[];
  kpi: {
    periodId: string;
    name: string;
    deadline: string;
    remaining: number;
  } | null;
  payroll: {
    period: string;
    periodId: string | null;
    status: PayrollPeriodStatus | null;
    periodEnd: string;
  };
  failedPayslips: number;
};

/** Hari terakhir bulan "YYYY-MM" sebagai "YYYY-MM-DD". */
export function lastDayOfMonth(period: string): string {
  const [year, month] = period
    .split('-')
    .map((part) => Number.parseInt(part, 10));
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

/**
 * Daftar "perlu tindakan" HR, urut tenggat terdekat (lalu jenis):
 * - slip PDF gagal dibuat: tenggat hari ini (karyawan tidak bisa mengunduh);
 * - pengajuan menunggu: tenggat = tanggal mulai pengajuan;
 * - penilaian KPI periode aktif yang belum final: tenggat periode;
 * - payroll bulan berjalan belum dibuat/final/dibayar: akhir bulan.
 */
export function buildActionItems(input: ActionInput): ActionItem[] {
  const item = (value: Omit<ActionItem, 'overdue'>): ActionItem => ({
    ...value,
    overdue: value.deadline < input.today,
  });
  const items: ActionItem[] = [];

  if (input.failedPayslips > 0) {
    items.push(
      item({
        type: ActionTypes.payslipPdfFailed,
        title: `${input.failedPayslips} slip PDF gagal dibuat, buat ulang`,
        count: input.failedPayslips,
        deadline: input.today,
        refId: null,
        link: '/hr/penggajian',
      }),
    );
  }

  for (const request of input.pendingRequests) {
    items.push(
      item({
        type: ActionTypes.leaveRequest,
        title: `Tinjau pengajuan ${request.label} ${request.employeeName}`,
        count: 1,
        deadline: request.startDate,
        refId: request.id,
        link: '/hr/kehadiran',
      }),
    );
  }

  if (input.kpi && input.kpi.remaining > 0) {
    items.push(
      item({
        type: ActionTypes.kpiReviews,
        title: `${input.kpi.remaining} penilaian KPI ${input.kpi.name} belum final`,
        count: input.kpi.remaining,
        deadline: input.kpi.deadline,
        refId: input.kpi.periodId,
        link: '/hr/kpi',
      }),
    );
  }

  const payrollTitle = payrollActionTitle(input.payroll);
  if (payrollTitle) {
    items.push(
      item({
        type: ActionTypes.payroll,
        title: payrollTitle,
        count: 1,
        deadline: input.payroll.periodEnd,
        refId: input.payroll.periodId,
        link: '/hr/penggajian',
      }),
    );
  }

  return items.sort(
    (a, b) =>
      a.deadline.localeCompare(b.deadline) ||
      TYPE_ORDER[a.type] - TYPE_ORDER[b.type] ||
      a.title.localeCompare(b.title, 'id-ID'),
  );
}

function payrollActionTitle(payroll: ActionInput['payroll']): string | null {
  const label = formatPeriodLabel(payroll.period);
  switch (payroll.status) {
    case null:
      return `Payroll ${label} belum dibuat`;
    case PayrollPeriodStatus.DRAFT:
      return `Payroll ${label} belum difinalkan`;
    case PayrollPeriodStatus.FINAL:
      return `Payroll ${label} belum ditandai dibayar`;
    case PayrollPeriodStatus.PAID:
      return null;
  }
}
