import { Module } from '@nestjs/common';
import { Clock } from '../../common/time/clock.js';
import { NotificationStreamService } from './notification-stream.service.js';
import {
  NotificationStreamController,
  NotificationsController,
} from './notifications.controller.js';
import { NotificationsListener } from './notifications.listener.js';
import { NotificationsService } from './notifications.service.js';

/**
 * Inti notifikasi: penyimpanan + listener event + publish Redis. Dipakai
 * API dan proses worker (event slip gaji siap dipancarkan di worker).
 * Butuh EventsModule dan RedisModule.
 */
@Module({
  providers: [NotificationsService, NotificationsListener, Clock],
  exports: [NotificationsService],
})
export class NotificationsCoreModule {}

/** Endpoint /notifications/me dan stream SSE (hanya API). */
@Module({
  imports: [NotificationsCoreModule],
  controllers: [NotificationsController, NotificationStreamController],
  providers: [NotificationStreamService, Clock],
})
export class NotificationsModule {}
