import { randomBytes } from 'node:crypto';
import {
  Inject,
  Injectable,
  Logger,
  type MessageEvent,
  type OnModuleDestroy,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Redis } from 'ioredis';
import {
  defer,
  filter,
  from,
  interval,
  map,
  merge,
  type Observable,
  Subject,
} from 'rxjs';
import { Clock } from '../../common/time/clock.js';
import { REDIS_CLIENT } from '../../redis/redis.constants.js';
import type { StreamTokenResponseDto } from './dto/notification.dto.js';
import {
  NOTIFICATION_CHANNEL,
  NotificationMessages,
  SSE_HEARTBEAT_MS,
  SSE_TOKEN_PATTERN,
  SSE_TOKEN_PREFIX,
  SSE_TOKEN_TTL_SECONDS,
} from './notifications.constants.js';
import {
  NotificationsService,
  type PublishedNotification,
} from './notifications.service.js';

/** Isi pesan pub/sub yang valid, atau null. */
export function parsePublished(message: string): PublishedNotification | null {
  try {
    const value = JSON.parse(message) as Partial<PublishedNotification>;
    return typeof value.userId === 'string' &&
      typeof value.notification?.id === 'string'
      ? (value as PublishedNotification)
      : null;
  } catch {
    return null;
  }
}

/**
 * Stream SSE notifikasi baru.
 *
 * EventSource tidak bisa mengirim header Authorization, jadi klien meminta
 * token sekali pakai (POST /notifications/me/stream-token, butuh JWT) yang
 * disimpan di Redis 60 detik dan dihapus saat dipakai (GETDEL).
 *
 * Notifikasi baru diterbitkan ke channel Redis oleh instance mana pun
 * (API atau worker). Setiap instance API berlangganan satu kali (koneksi
 * Redis terpisah, dibuat saat stream pertama dibuka) lalu meneruskan pesan
 * ke klien SSE lokal milik userId yang sama.
 */
@Injectable()
export class NotificationStreamService implements OnModuleDestroy {
  private readonly logger = new Logger(NotificationStreamService.name);
  private readonly incoming = new Subject<PublishedNotification>();
  private subscriber?: Promise<Redis>;

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly notifications: NotificationsService,
    private readonly clock: Clock,
  ) {}

  async issueToken(userId: string): Promise<StreamTokenResponseDto> {
    const token = randomBytes(32).toString('base64url');
    await this.redis.set(
      `${SSE_TOKEN_PREFIX}${token}`,
      userId,
      'EX',
      SSE_TOKEN_TTL_SECONDS,
    );
    return {
      token,
      expiresIn: SSE_TOKEN_TTL_SECONDS,
      expiresAt: new Date(
        this.clock.now().getTime() + SSE_TOKEN_TTL_SECONDS * 1000,
      ).toISOString(),
    };
  }

  /** userId pemilik token; token langsung dihapus (sekali pakai). 401 jika tidak valid. */
  async consumeToken(token: string): Promise<string> {
    if (!SSE_TOKEN_PATTERN.test(token)) {
      throw new UnauthorizedException(NotificationMessages.invalidStreamToken);
    }
    const userId = await this.redis.getdel(`${SSE_TOKEN_PREFIX}${token}`);
    if (!userId) {
      throw new UnauthorizedException(NotificationMessages.invalidStreamToken);
    }
    return userId;
  }

  /**
   * Event untuk satu user: `ready` (jumlah belum dibaca) saat terhubung,
   * `notification` untuk setiap notifikasi baru, dan `ping` berkala.
   */
  async stream(userId: string): Promise<Observable<MessageEvent>> {
    await this.ensureSubscribed();
    const ready = defer(() =>
      from(this.notifications.unreadCount(userId)).pipe(
        map((count) => ({ type: 'ready', data: { unreadCount: count } })),
      ),
    );
    const notifications = this.incoming.pipe(
      filter((message) => message.userId === userId),
      map((message) => ({
        id: message.notification.id,
        type: 'notification',
        data: message.notification,
      })),
    );
    const heartbeat = interval(SSE_HEARTBEAT_MS).pipe(
      map(() => ({ type: 'ping', data: {} })),
    );
    return merge(ready, notifications, heartbeat);
  }

  /** Untuk test: pesan pub/sub seolah datang dari Redis. */
  dispatch(message: string): void {
    const parsed = parsePublished(message);
    if (parsed) {
      this.incoming.next(parsed);
    } else {
      this.logger.warn(
        'Pesan notifikasi tidak valid di channel Redis diabaikan',
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.incoming.complete();
    const subscriber = await this.subscriber?.catch(() => undefined);
    subscriber?.disconnect();
  }

  private ensureSubscribed(): Promise<Redis> {
    this.subscriber ??= this.subscribe().catch((error: unknown) => {
      this.subscriber = undefined;
      this.logger.error(
        `Berlangganan ${NOTIFICATION_CHANNEL} gagal: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new ServiceUnavailableException(
        NotificationMessages.streamUnavailable,
      );
    });
    return this.subscriber;
  }

  private async subscribe(): Promise<Redis> {
    // Mode subscribe memakai koneksi sendiri (tidak bisa menjalankan perintah lain).
    const subscriber = this.redis.duplicate();
    subscriber.on('message', (channel: string, message: string) => {
      if (channel === NOTIFICATION_CHANNEL) {
        this.dispatch(message);
      }
    });
    subscriber.on('error', (error: Error) => {
      this.logger.warn(`Subscriber notifikasi: ${error.message}`);
    });
    try {
      await subscriber.subscribe(NOTIFICATION_CHANNEL);
    } catch (error) {
      // Tutup koneksi duplikat agar percobaan berikutnya tidak menumpuk koneksi.
      subscriber.disconnect();
      throw error;
    }
    return subscriber;
  }
}
