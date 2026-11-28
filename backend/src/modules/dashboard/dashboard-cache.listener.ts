import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { AppEvents } from '../../common/events/app-events.js';
import { HrDashboardService } from './hr-dashboard.service.js';

/**
 * Invalidasi cache /dashboard/hr saat ada absen (termasuk job alpa dan cuti
 * yang disetujui), pengajuan baru/dibatalkan/diputuskan, atau perubahan
 * payroll. Perubahan lain (KPI, slip PDF) ikut terlihat setelah TTL 60 detik.
 */
@Injectable()
export class DashboardCacheListener {
  constructor(private readonly hrDashboard: HrDashboardService) {}

  @OnEvent(AppEvents.attendanceChanged, { async: true, promisify: true })
  @OnEvent(AppEvents.leaveRequestSubmitted, { async: true, promisify: true })
  @OnEvent(AppEvents.leaveRequestReviewed, { async: true, promisify: true })
  @OnEvent(AppEvents.leaveRequestCancelled, { async: true, promisify: true })
  @OnEvent(AppEvents.payrollChanged, { async: true, promisify: true })
  invalidate(): Promise<void> {
    return this.hrDashboard.invalidate();
  }
}
