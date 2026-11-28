import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  AppEvents,
  type LeaveRequestReviewedEvent,
  type LeaveRequestSubmittedEvent,
  type PayslipReadyEvent,
} from '../../common/events/app-events.js';
import {
  type NotificationContent,
  payslipReadyContent,
  reviewedContent,
  submittedContent,
} from './notification-content.js';
import { NotificationsService } from './notifications.service.js';

/**
 * Penerjemah event internal menjadi notifikasi. Penerima:
 * - pengajuan baru -> semua HR aktif, kecuali HR yang mengajukan sendiri;
 * - pengajuan disetujui/ditolak -> karyawan pengaju;
 * - slip gaji siap -> karyawan pemilik slip (dipancarkan worker PDF).
 * Gagal membuat notifikasi tidak menggagalkan aksi asalnya (hanya dicatat).
 */
@Injectable()
export class NotificationsListener {
  private readonly logger = new Logger(NotificationsListener.name);

  constructor(private readonly notifications: NotificationsService) {}

  @OnEvent(AppEvents.leaveRequestSubmitted, { async: true, promisify: true })
  async onLeaveRequestSubmitted(event: LeaveRequestSubmittedEvent) {
    const recipients = await this.notifications.activeHrUserIds(
      event.employeeUserId,
    );
    return this.send(recipients, submittedContent(event));
  }

  @OnEvent(AppEvents.leaveRequestReviewed, { async: true, promisify: true })
  onLeaveRequestReviewed(event: LeaveRequestReviewedEvent) {
    return this.send([event.employeeUserId], reviewedContent(event));
  }

  @OnEvent(AppEvents.payslipReady, { async: true, promisify: true })
  onPayslipReady(event: PayslipReadyEvent) {
    return this.send([event.employeeUserId], payslipReadyContent(event));
  }

  private async send(userIds: string[], content: NotificationContent) {
    try {
      return await this.notifications.notify(userIds, content);
    } catch (error) {
      this.logger.error(
        `Notifikasi ${content.type} gagal dibuat: ${error instanceof Error ? error.message : String(error)}`,
      );
      return [];
    }
  }
}
