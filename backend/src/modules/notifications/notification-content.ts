import type {
  LeaveRequestReviewedEvent,
  LeaveRequestSubmittedEvent,
  PayslipReadyEvent,
} from '../../common/events/app-events.js';
import {
  LeaveRequestKind,
  LeaveRequestStatus,
  NotificationType,
} from '../../generated/prisma/enums.js';
import { formatPeriodLabel } from '../payroll/payslip-pdf.renderer.js';
import { NotificationLinks } from './notifications.constants.js';

/** Isi satu notifikasi (penerima ditentukan listener). */
export type NotificationContent = {
  type: NotificationType;
  title: string;
  body: string | null;
  link: string;
};

const dateFormat = new Intl.DateTimeFormat('id-ID', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

const formatDate = (date: string) =>
  dateFormat.format(new Date(`${date}T00:00:00.000Z`));

/** "1 Desember 2026" atau "1 Desember 2026 - 3 Desember 2026". */
export function formatDateRange(start: string, end: string): string {
  return start === end
    ? formatDate(start)
    : `${formatDate(start)} - ${formatDate(end)}`;
}

/** "WFH", "dinas luar", atau nama jenis cuti ("Cuti tahunan"). */
export function requestLabel(
  kind: LeaveRequestKind,
  leaveTypeName: string | null,
): string {
  switch (kind) {
    case LeaveRequestKind.WFH:
      return 'WFH';
    case LeaveRequestKind.BUSINESS_TRIP:
      return 'dinas luar';
    case LeaveRequestKind.LEAVE:
      return leaveTypeName ?? 'cuti';
  }
}

/** Untuk HR: "<nama> mengajukan <jenis>". */
export function submittedContent(
  event: LeaveRequestSubmittedEvent,
): NotificationContent {
  return {
    type: NotificationType.LEAVE_REQUEST_SUBMITTED,
    title: `${event.employeeName} mengajukan ${requestLabel(event.kind, event.leaveTypeName)}`,
    body: formatDateRange(event.startDate, event.endDate),
    link: NotificationLinks.hrRequests,
  };
}

/** Untuk karyawan: "Pengajuan <jenis> disetujui/ditolak" + catatan HR. */
export function reviewedContent(
  event: LeaveRequestReviewedEvent,
): NotificationContent {
  const verdict =
    event.status === LeaveRequestStatus.APPROVED ? 'disetujui' : 'ditolak';
  const range = formatDateRange(event.startDate, event.endDate);
  return {
    type: NotificationType.LEAVE_REQUEST_REVIEWED,
    title: `Pengajuan ${requestLabel(event.kind, event.leaveTypeName)} ${verdict}`,
    body: event.reviewNote
      ? `${range}. Catatan HR: ${event.reviewNote}`
      : range,
    link: NotificationLinks.myRequests,
  };
}

/** Untuk karyawan: "Slip gaji <bulan> sudah siap". */
export function payslipReadyContent(
  event: PayslipReadyEvent,
): NotificationContent {
  return {
    type: NotificationType.PAYSLIP_READY,
    title: `Slip gaji ${formatPeriodLabel(event.period)} sudah siap`,
    body: 'PDF slip bisa dilihat dan diunduh di menu Gaji & Manfaat.',
    link: NotificationLinks.myPayslips,
  };
}
