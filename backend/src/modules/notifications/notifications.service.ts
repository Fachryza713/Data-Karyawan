import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Redis } from 'ioredis';
import {
  buildPageMeta,
  pageToSkipTake,
} from '../../common/dto/pagination.dto.js';
import { Clock } from '../../common/time/clock.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { Role } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { REDIS_CLIENT } from '../../redis/redis.constants.js';
import type {
  ListNotificationsQueryDto,
  NotificationListResponseDto,
  NotificationResponseDto,
} from './dto/notification.dto.js';
import type { NotificationContent } from './notification-content.js';
import {
  NOTIFICATION_CHANNEL,
  NotificationMessages,
} from './notifications.constants.js';

export const NOTIFICATION_SELECT = {
  id: true,
  userId: true,
  type: true,
  title: true,
  body: true,
  link: true,
  readAt: true,
  createdAt: true,
} as const satisfies Prisma.NotificationSelect;

type NotificationRow = Prisma.NotificationGetPayload<{
  select: typeof NOTIFICATION_SELECT;
}>;

export function toNotificationDto(
  row: NotificationRow,
): NotificationResponseDto {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    link: row.link,
    readAt: row.readAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Pesan di channel Redis: notifikasi baru untuk satu user. */
export type PublishedNotification = {
  userId: string;
  notification: NotificationResponseDto;
};

/**
 * Notifikasi in-app. Dibuat oleh NotificationsListener dari event internal;
 * setiap notifikasi baru diterbitkan ke Redis pub/sub supaya stream SSE di
 * semua instance API menerimanya. Pembaca selalu user dari JWT: notifikasi
 * milik user lain tidak pernah terlihat atau bisa diubah (404).
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly clock: Clock,
  ) {}

  /** HR aktif, kecuali `excludeUserId` (HR yang mengajukan sendiri). */
  async activeHrUserIds(excludeUserId?: string): Promise<string[]> {
    const users = await this.prisma.client.user.findMany({
      where: {
        role: Role.HR,
        isActive: true,
        ...(excludeUserId ? { id: { not: excludeUserId } } : {}),
      },
      select: { id: true },
    });
    return users.map((user) => user.id);
  }

  /** Simpan satu notifikasi per penerima, lalu terbitkan ke Redis. */
  async notify(
    userIds: readonly string[],
    content: NotificationContent,
  ): Promise<NotificationResponseDto[]> {
    const recipients = [...new Set(userIds)];
    if (recipients.length === 0) {
      return [];
    }
    const rows = await this.prisma.client.notification.createManyAndReturn({
      data: recipients.map((userId) => ({ userId, ...content })),
      select: NOTIFICATION_SELECT,
    });
    await Promise.all(rows.map((row) => this.publish(row)));
    return rows.map(toNotificationDto);
  }

  async list(
    userId: string,
    query: ListNotificationsQueryDto,
  ): Promise<NotificationListResponseDto> {
    const where: Prisma.NotificationWhereInput = {
      userId,
      ...(query.unread === true ? { readAt: null } : {}),
      ...(query.unread === false ? { readAt: { not: null } } : {}),
    };
    const [rows, total, unreadCount] = await Promise.all([
      this.prisma.client.notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageToSkipTake(query.page, query.limit),
        select: NOTIFICATION_SELECT,
      }),
      this.prisma.client.notification.count({ where }),
      this.unreadCount(userId),
    ]);
    return {
      data: rows.map(toNotificationDto),
      meta: buildPageMeta(query.page, query.limit, total),
      unreadCount,
    };
  }

  unreadCount(userId: string): Promise<number> {
    return this.prisma.client.notification.count({
      where: { userId, readAt: null },
    });
  }

  /**
   * Tandai dibaca. Filter selalu (id, userId): notifikasi orang lain = 404
   * dan tidak tersentuh. Yang sudah dibaca tidak diubah (readAt pertama tetap).
   */
  async markRead(userId: string, id: string): Promise<NotificationResponseDto> {
    await this.prisma.client.notification.updateMany({
      where: { id, userId, readAt: null },
      data: { readAt: this.clock.now() },
    });
    const row = await this.prisma.client.notification.findFirst({
      where: { id, userId },
      select: NOTIFICATION_SELECT,
    });
    if (!row) {
      throw new NotFoundException(NotificationMessages.notFound);
    }
    return toNotificationDto(row);
  }

  async markAllRead(userId: string): Promise<{ updated: number }> {
    const { count } = await this.prisma.client.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: this.clock.now() },
    });
    return { updated: count };
  }

  /** Gagal publish hanya dicatat: notifikasi tetap tersimpan dan terlihat saat dimuat ulang. */
  private async publish(row: NotificationRow): Promise<void> {
    const message: PublishedNotification = {
      userId: row.userId,
      notification: toNotificationDto(row),
    };
    try {
      await this.redis.publish(NOTIFICATION_CHANNEL, JSON.stringify(message));
    } catch (error) {
      this.logger.warn(
        `Notifikasi ${row.id} tidak terkirim ke stream: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
