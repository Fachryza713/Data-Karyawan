import type {
  LeaveRequestKind,
  LeaveRequestStatus,
} from '../../generated/prisma/enums.js';

/**
 * Event internal (@nestjs/event-emitter). Service memancarkan event setelah
 * transaksinya commit; modul lain (notifikasi, cache dashboard) bereaksi
 * lewat @OnEvent tanpa saling memanggil langsung.
 */
export const AppEvents = {
  leaveRequestSubmitted: 'leave.request.submitted',
  leaveRequestReviewed: 'leave.request.reviewed',
  leaveRequestCancelled: 'leave.request.cancelled',
  attendanceChanged: 'attendance.changed',
  payrollChanged: 'payroll.changed',
  payslipReady: 'payslip.ready',
} as const;

export type LeaveRequestSubmittedEvent = {
  requestId: string;
  /** Akun pengaju (dikecualikan dari penerima jika ia HR). */
  employeeUserId: string;
  employeeName: string;
  kind: LeaveRequestKind;
  /** Nama jenis cuti untuk kind LEAVE, contoh "Cuti tahunan". */
  leaveTypeName: string | null;
  startDate: string;
  endDate: string;
};

export type LeaveRequestReviewedEvent = {
  requestId: string;
  employeeUserId: string;
  kind: LeaveRequestKind;
  leaveTypeName: string | null;
  status:
    typeof LeaveRequestStatus.APPROVED | typeof LeaveRequestStatus.REJECTED;
  startDate: string;
  endDate: string;
  reviewNote: string | null;
};

export type LeaveRequestCancelledEvent = { requestId: string };

export type AttendanceChangedEvent = {
  /** Tanggal WIB yang berubah, "YYYY-MM-DD" (rentang: tanggal awal). */
  date: string;
  reason: 'clock_in' | 'clock_out' | 'absence_job' | 'leave_approved';
};

export type PayrollChangedEvent = {
  periodId: string;
  reason:
    'create' | 'run' | 'item_update' | 'finalize' | 'mark_paid' | 'reopen';
};

export type PayslipReadyEvent = {
  payrollItemId: string;
  employeeUserId: string;
  /** "YYYY-MM". */
  period: string;
};

/** Payload per nama event; dipakai DomainEvents supaya tipe selalu cocok. */
export type AppEventMap = {
  [AppEvents.leaveRequestSubmitted]: LeaveRequestSubmittedEvent;
  [AppEvents.leaveRequestReviewed]: LeaveRequestReviewedEvent;
  [AppEvents.leaveRequestCancelled]: LeaveRequestCancelledEvent;
  [AppEvents.attendanceChanged]: AttendanceChangedEvent;
  [AppEvents.payrollChanged]: PayrollChangedEvent;
  [AppEvents.payslipReady]: PayslipReadyEvent;
};

export type AppEventName = keyof AppEventMap;
