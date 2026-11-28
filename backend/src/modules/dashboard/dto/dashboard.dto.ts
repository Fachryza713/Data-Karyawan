import { ApiProperty } from '@nestjs/swagger';
import { NamedRefDto } from '../../../common/dto/named-ref.dto.js';
import { AttendanceSummaryResponseDto } from '../../attendance/dto/attendance-response.dto.js';
import {
  AttendanceMode,
  AttendanceStatus,
  KpiPeriodStatus,
  LeaveRequestKind,
  PayrollPeriodStatus,
  SlipStatus,
} from '../../../generated/prisma/enums.js';
import { ActionTypes } from '../dashboard-rules.js';

// ---------------------------------------------------------------------------
// /dashboard/me (karyawan). Sengaja tanpa data KPI (PRD 6.5).
// ---------------------------------------------------------------------------

export class DashboardEmployeeDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'BRT-2024-0003' })
  nip: string;

  @ApiProperty({ example: 'Raditya Pratama' })
  fullName: string;

  @ApiProperty({ type: NamedRefDto })
  department: NamedRefDto;

  @ApiProperty({ type: NamedRefDto })
  position: NamedRefDto;
}

export class DashboardShiftDto {
  @ApiProperty({ example: 'Reguler' })
  name: string;

  @ApiProperty({ example: '08:30' })
  startTime: string;

  @ApiProperty({ example: '17:30' })
  endTime: string;

  @ApiProperty({ example: 15 })
  lateToleranceMin: number;
}

export class DashboardAttendanceDto {
  @ApiProperty({ enum: AttendanceStatus })
  status: AttendanceStatus;

  @ApiProperty({ enum: AttendanceMode, nullable: true })
  mode: AttendanceMode | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  clockInAt: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  clockOutAt: string | null;

  @ApiProperty({ example: 0 })
  lateMinutes: number;
}

export class DashboardRemoteWorkDto {
  @ApiProperty({ format: 'uuid' })
  requestId: string;

  @ApiProperty({ enum: [LeaveRequestKind.WFH, LeaveRequestKind.BUSINESS_TRIP] })
  kind: LeaveRequestKind;

  @ApiProperty({ format: 'date' })
  startDate: string;

  @ApiProperty({ format: 'date' })
  endDate: string;

  @ApiProperty({ type: String, nullable: true })
  destination: string | null;
}

export class DashboardLeaveBalanceDto {
  @ApiProperty({ example: 2026 })
  year: number;

  @ApiProperty({ example: 12 })
  quota: number;

  @ApiProperty({ example: 4 })
  used: number;

  @ApiProperty({ example: 8 })
  remaining: number;

  @ApiProperty({
    example: 2,
    description: 'Hari cuti tahunan yang masih menunggu',
  })
  pendingDays: number;
}

export class DashboardPayslipDto {
  @ApiProperty({ format: 'uuid' })
  periodId: string;

  @ApiProperty({ example: '2026-11' })
  period: string;

  @ApiProperty({ enum: [PayrollPeriodStatus.FINAL, PayrollPeriodStatus.PAID] })
  status: PayrollPeriodStatus;

  @ApiProperty({
    type: String,
    example: '15307526.00',
    description: 'Take home pay (teks)',
  })
  net: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  paidAt: string | null;

  @ApiProperty({ enum: SlipStatus, description: 'Status PDF slip' })
  pdfStatus: SlipStatus;
}

export class DashboardMeResponseDto {
  @ApiProperty({ format: 'date', description: 'Hari ini (WIB)' })
  today: string;

  @ApiProperty()
  isWorkday: boolean;

  @ApiProperty({ type: DashboardEmployeeDto })
  employee: DashboardEmployeeDto;

  @ApiProperty({ type: DashboardShiftDto })
  shift: DashboardShiftDto;

  @ApiProperty({
    type: DashboardAttendanceDto,
    nullable: true,
    description: 'Absen hari ini',
  })
  attendanceToday: DashboardAttendanceDto | null;

  @ApiProperty({
    type: DashboardRemoteWorkDto,
    nullable: true,
    description: 'Izin WFH/dinas luar yang disetujui untuk hari ini',
  })
  remoteWorkToday: DashboardRemoteWorkDto | null;

  @ApiProperty({ type: DashboardLeaveBalanceDto, nullable: true })
  leaveBalance: DashboardLeaveBalanceDto | null;

  @ApiProperty({ example: 1, description: 'Pengajuan saya yang menunggu' })
  pendingRequests: number;

  @ApiProperty({
    type: DashboardPayslipDto,
    nullable: true,
    description: 'Slip terakhir yang terbit',
  })
  latestPayslip: DashboardPayslipDto | null;

  @ApiProperty({
    example: 3,
    description: 'Manfaat (BPJS/asuransi) berstatus aktif',
  })
  activeBenefits: number;
}

// ---------------------------------------------------------------------------
// /dashboard/hr
// ---------------------------------------------------------------------------

export class HrEmployeesSummaryDto {
  @ApiProperty({ example: 29 })
  active: number;

  @ApiProperty({ example: 6 })
  departments: number;

  @ApiProperty({ example: 18 })
  positions: number;
}

export class HrPendingRequestsDto {
  @ApiProperty({ example: 4 })
  total: number;

  @ApiProperty({ example: 2 })
  leave: number;

  @ApiProperty({ example: 1 })
  wfh: number;

  @ApiProperty({ example: 1 })
  businessTrip: number;
}

export class HrPayrollSummaryDto {
  @ApiProperty({ example: '2026-11', description: 'Bulan berjalan (WIB)' })
  period: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  periodId: string | null;

  @ApiProperty({
    enum: PayrollPeriodStatus,
    nullable: true,
    description: 'Null = belum dibuat',
  })
  status: PayrollPeriodStatus | null;

  @ApiProperty({ example: 29 })
  itemCount: number;

  @ApiProperty({ type: String, example: '254000000.00' })
  totalNet: string;

  @ApiProperty({ example: 0, description: 'Slip PDF FAILED di periode ini' })
  failedPayslips: number;
}

export class HrKpiProgressDto {
  @ApiProperty({ format: 'uuid' })
  periodId: string;

  @ApiProperty({ example: 'Q4 2026' })
  name: string;

  @ApiProperty({ enum: KpiPeriodStatus })
  status: KpiPeriodStatus;

  @ApiProperty({ format: 'date' })
  deadline: string;

  @ApiProperty({ example: 12 })
  daysToDeadline: number;

  @ApiProperty()
  isOverdue: boolean;

  @ApiProperty({ example: 128 })
  total: number;

  @ApiProperty({ example: 108 })
  finalized: number;

  @ApiProperty({ example: 84 })
  percentFinalized: number;

  @ApiProperty({ type: String, nullable: true, example: '82.4' })
  averageScore: string | null;
}

export class ActionItemDto {
  @ApiProperty({ enum: Object.values(ActionTypes) })
  type: string;

  @ApiProperty({ example: 'Tinjau pengajuan WFH Raditya Pratama' })
  title: string;

  @ApiProperty({ example: 1 })
  count: number;

  @ApiProperty({
    format: 'date',
    description: 'Tenggat (WIB); daftar diurutkan dari sini',
  })
  deadline: string;

  @ApiProperty()
  overdue: boolean;

  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  refId: string | null;

  @ApiProperty({ example: '/hr/kehadiran' })
  link: string;
}

export class DashboardHrResponseDto {
  @ApiProperty({ format: 'date' })
  today: string;

  @ApiProperty()
  isWorkday: boolean;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Waktu data dihitung (cache 60 detik)',
  })
  generatedAt: string;

  @ApiProperty({ type: HrEmployeesSummaryDto })
  employees: HrEmployeesSummaryDto;

  @ApiProperty({
    type: AttendanceSummaryResponseDto,
    description: 'Kehadiran hari ini per status (NOT_YET = belum absen)',
  })
  attendanceToday: AttendanceSummaryResponseDto;

  @ApiProperty({ type: HrPendingRequestsDto })
  pendingRequests: HrPendingRequestsDto;

  @ApiProperty({ type: HrPayrollSummaryDto })
  payroll: HrPayrollSummaryDto;

  @ApiProperty({
    type: HrKpiProgressDto,
    nullable: true,
    description: 'Periode KPI aktif',
  })
  kpi: HrKpiProgressDto | null;

  @ApiProperty({ type: [ActionItemDto], description: 'Urut tenggat terdekat' })
  actionItems: ActionItemDto[];
}
