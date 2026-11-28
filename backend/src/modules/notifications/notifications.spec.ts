import { jest } from '@jest/globals';
import {
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import type { Redis } from 'ioredis';
import { firstValueFrom, take, toArray } from 'rxjs';
import { type QueryArgs, queryMock } from '../../../test/fixtures/employees.js';
import {
  AppEvents,
  type LeaveRequestSubmittedEvent,
} from '../../common/events/app-events.js';
import { DomainEvents } from '../../common/events/domain-events.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  formatDateRange,
  payslipReadyContent,
  requestLabel,
  reviewedContent,
  submittedContent,
} from './notification-content.js';
import {
  NotificationStreamService,
  parsePublished,
} from './notification-stream.service.js';
import { NotificationsListener } from './notifications.listener.js';
import { NotificationsService } from './notifications.service.js';

const NOW = new Date('2026-11-28T03:00:00.000Z');
const HR_1 = 'user-hr-1';
const HR_2 = 'user-hr-2';
const EMPLOYEE_USER = 'user-karyawan';

const row = (overrides: Record<string, unknown> = {}) => ({
  id: 'notif-1',
  userId: EMPLOYEE_USER,
  type: 'LEAVE_REQUEST_REVIEWED',
  title: 'Pengajuan WFH disetujui',
  body: '1 Desember 2026',
  link: '/app/kehadiran',
  readAt: null,
  createdAt: NOW,
  ...overrides,
});

function setupService() {
  const client = {
    user: {
      findMany: queryMock().mockResolvedValue([{ id: HR_1 }, { id: HR_2 }]),
    },
    notification: {
      createManyAndReturn: queryMock().mockImplementation((args) =>
        Promise.resolve(
          (args.data as unknown as { userId: string }[]).map((data, i) =>
            row({ ...data, id: `notif-${i + 1}` }),
          ),
        ),
      ),
      findMany: queryMock().mockResolvedValue([row()]),
      findFirst: queryMock().mockResolvedValue(row({ readAt: NOW })),
      count: queryMock().mockResolvedValue(3),
      updateMany: queryMock().mockResolvedValue({ count: 1 }),
    },
  };
  const redis = {
    publish: jest.fn(() => Promise.resolve(1)),
    set: jest.fn(() => Promise.resolve('OK')),
    getdel: jest.fn<(key: string) => Promise<string | null>>(),
  };
  const service = new NotificationsService(
    { client } as unknown as PrismaService,
    redis as unknown as Redis,
    { now: () => NOW },
  );
  return { service, client, redis };
}

const args = (mock: { mock: { calls: QueryArgs[][] } }, index = 0) =>
  mock.mock.calls[index][0];

const submitted: LeaveRequestSubmittedEvent = {
  requestId: 'req-1',
  employeeUserId: HR_2,
  employeeName: 'Dian Sastro',
  kind: 'LEAVE',
  leaveTypeName: 'Cuti tahunan',
  startDate: '2026-12-01',
  endDate: '2026-12-03',
};

describe('isi notifikasi', () => {
  it('label pengajuan dan rentang tanggal', () => {
    expect(requestLabel('WFH', null)).toBe('WFH');
    expect(requestLabel('BUSINESS_TRIP', null)).toBe('dinas luar');
    expect(requestLabel('LEAVE', 'Sakit')).toBe('Sakit');
    expect(requestLabel('LEAVE', null)).toBe('cuti');
    expect(formatDateRange('2026-12-01', '2026-12-01')).toBe('1 Desember 2026');
    expect(formatDateRange('2026-11-30', '2026-12-02')).toBe(
      '30 November 2026 - 2 Desember 2026',
    );
  });

  it('pengajuan baru (HR), keputusan (karyawan), slip siap (karyawan)', () => {
    expect(submittedContent(submitted)).toEqual({
      type: 'LEAVE_REQUEST_SUBMITTED',
      title: 'Dian Sastro mengajukan Cuti tahunan',
      body: '1 Desember 2026 - 3 Desember 2026',
      link: '/hr/kehadiran',
    });
    expect(
      reviewedContent({
        requestId: 'req-1',
        employeeUserId: EMPLOYEE_USER,
        kind: 'WFH',
        leaveTypeName: null,
        status: 'REJECTED',
        startDate: '2026-12-01',
        endDate: '2026-12-01',
        reviewNote: 'Ada rapat klien',
      }),
    ).toEqual({
      type: 'LEAVE_REQUEST_REVIEWED',
      title: 'Pengajuan WFH ditolak',
      body: '1 Desember 2026. Catatan HR: Ada rapat klien',
      link: '/app/kehadiran',
    });
    expect(
      payslipReadyContent({
        payrollItemId: 'item-1',
        employeeUserId: EMPLOYEE_USER,
        period: '2026-11',
      }),
    ).toMatchObject({
      type: 'PAYSLIP_READY',
      title: 'Slip gaji November 2026 sudah siap',
      link: '/app/gaji',
    });
  });
});

describe('NotificationsListener: event -> notifikasi untuk penerima yang benar', () => {
  async function setupApp() {
    const notify = jest
      .fn<NotificationsService['notify']>()
      .mockResolvedValue([]);
    const activeHrUserIds = jest
      .fn<NotificationsService['activeHrUserIds']>()
      .mockResolvedValue([HR_1]);
    const moduleRef = await Test.createTestingModule({
      imports: [EventEmitterModule.forRoot()],
      providers: [
        DomainEvents,
        NotificationsListener,
        {
          provide: NotificationsService,
          useValue: { notify, activeHrUserIds },
        },
      ],
    }).compile();
    await moduleRef.init();
    return {
      moduleRef,
      notify,
      activeHrUserIds,
      events: moduleRef.get(DomainEvents),
    };
  }

  const settle = () => new Promise((resolve) => setImmediate(resolve));

  it('pengajuan baru -> semua HR aktif kecuali pengaju', async () => {
    const { moduleRef, notify, activeHrUserIds, events } = await setupApp();

    events.emit(AppEvents.leaveRequestSubmitted, submitted);
    await settle();

    expect(activeHrUserIds).toHaveBeenCalledWith(HR_2);
    expect(notify).toHaveBeenCalledWith([HR_1], submittedContent(submitted));
    await moduleRef.close();
  });

  it('disetujui/ditolak -> karyawan pengaju; slip siap -> pemilik slip', async () => {
    const { moduleRef, notify, events } = await setupApp();

    events.emit(AppEvents.leaveRequestReviewed, {
      requestId: 'req-1',
      employeeUserId: EMPLOYEE_USER,
      kind: 'BUSINESS_TRIP',
      leaveTypeName: null,
      status: 'APPROVED',
      startDate: '2026-12-01',
      endDate: '2026-12-02',
      reviewNote: null,
    });
    events.emit(AppEvents.payslipReady, {
      payrollItemId: 'item-1',
      employeeUserId: 'user-budi',
      period: '2026-11',
    });
    await settle();

    expect(
      notify.mock.calls.map(([users, content]) => [users, content.type]),
    ).toEqual([
      [[EMPLOYEE_USER], 'LEAVE_REQUEST_REVIEWED'],
      [['user-budi'], 'PAYSLIP_READY'],
    ]);
    await moduleRef.close();
  });

  it('event lain (absen, payroll) tidak membuat notifikasi; gagal simpan tidak melempar', async () => {
    const { moduleRef, notify, events } = await setupApp();
    events.emit(AppEvents.attendanceChanged, {
      date: '2026-11-28',
      reason: 'clock_in',
    });
    await settle();
    expect(notify).not.toHaveBeenCalled();

    notify.mockRejectedValue(new Error('DB down'));
    const listener = moduleRef.get(NotificationsListener);
    await expect(
      listener.onPayslipReady({
        payrollItemId: 'i',
        employeeUserId: 'u',
        period: '2026-11',
      }),
    ).resolves.toEqual([]);
    await moduleRef.close();
  });
});

describe('NotificationsService', () => {
  it('HR penerima: role HR, akun aktif, tanpa pengaju', async () => {
    const { service, client } = setupService();
    await expect(service.activeHrUserIds(HR_2)).resolves.toEqual([HR_1, HR_2]);
    expect(args(client.user.findMany).where).toEqual({
      role: 'HR',
      isActive: true,
      id: { not: HR_2 },
    });
  });

  it('notify: satu baris per penerima (tanpa duplikat), lalu publish ke Redis per user', async () => {
    const { service, client, redis } = setupService();

    const created = await service.notify(
      [HR_1, HR_1, HR_2],
      submittedContent(submitted),
    );

    expect(
      args(client.notification.createManyAndReturn)
        .data as unknown as unknown[],
    ).toHaveLength(2);
    expect(created.map((n) => n.id)).toEqual(['notif-1', 'notif-2']);
    expect(redis.publish).toHaveBeenCalledTimes(2);
    const [channel, message] = redis.publish.mock.calls[0] as unknown as [
      string,
      string,
    ];
    expect(channel).toBe('hris:notifications');
    expect(JSON.parse(message)).toMatchObject({
      userId: HR_1,
      notification: { id: 'notif-1', type: 'LEAVE_REQUEST_SUBMITTED' },
    });
  });

  it('Redis gagal publish: notifikasi tetap tersimpan', async () => {
    const { service, redis } = setupService();
    redis.publish.mockRejectedValue(new Error('down'));
    await expect(
      service.notify([HR_1], submittedContent(submitted)),
    ).resolves.toHaveLength(1);
    await expect(
      service.notify([], submittedContent(submitted)),
    ).resolves.toEqual([]);
  });

  it('daftar: hanya milik user, filter belum dibaca, pagination + unreadCount', async () => {
    const { service, client } = setupService();

    await expect(
      service.list(EMPLOYEE_USER, { unread: true, page: 2, limit: 5 }),
    ).resolves.toMatchObject({
      unreadCount: 3,
      meta: { page: 2, limit: 5, total: 3 },
    });
    expect(args(client.notification.findMany)).toMatchObject({
      where: { userId: EMPLOYEE_USER, readAt: null },
      skip: 5,
      take: 5,
    });
  });

  it('tandai dibaca: where selalu (id, userId); milik user lain = 404 dan tidak berubah', async () => {
    const { service, client } = setupService();

    await expect(
      service.markRead(EMPLOYEE_USER, 'notif-1'),
    ).resolves.toMatchObject({
      readAt: NOW.toISOString(),
    });
    expect(args(client.notification.updateMany)).toEqual({
      where: { id: 'notif-1', userId: EMPLOYEE_USER, readAt: null },
      data: { readAt: NOW },
    });

    client.notification.updateMany.mockResolvedValue({ count: 0 });
    client.notification.findFirst.mockResolvedValue(null);
    await expect(service.markRead('user-lain', 'notif-1')).rejects.toThrow(
      NotFoundException,
    );
    expect(args(client.notification.updateMany, 1).where).toEqual({
      id: 'notif-1',
      userId: 'user-lain',
      readAt: null,
    });
  });

  it('tandai semua dibaca: hanya milik user', async () => {
    const { service, client } = setupService();
    client.notification.updateMany.mockResolvedValue({ count: 4 });
    await expect(service.markAllRead(EMPLOYEE_USER)).resolves.toEqual({
      updated: 4,
    });
    expect(args(client.notification.updateMany).where).toEqual({
      userId: EMPLOYEE_USER,
      readAt: null,
    });
  });
});

describe('NotificationStreamService', () => {
  function setupStream() {
    const { service, redis } = setupService();
    const subscriber = {
      on: jest.fn(),
      subscribe: jest.fn(() => Promise.resolve(1)),
      disconnect: jest.fn(),
    };
    const fullRedis = { ...redis, duplicate: jest.fn(() => subscriber) };
    const stream = new NotificationStreamService(
      fullRedis as unknown as Redis,
      service,
      { now: () => NOW },
    );
    return { stream, redis: fullRedis, subscriber };
  }

  it('token: acak, disimpan 60 detik, sekali pakai (GETDEL)', async () => {
    const { stream, redis } = setupStream();

    const issued = await stream.issueToken(EMPLOYEE_USER);
    expect(issued.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(issued.expiresAt).toBe('2026-11-28T03:01:00.000Z');
    expect(redis.set).toHaveBeenCalledWith(
      `hris:sse-token:${issued.token}`,
      EMPLOYEE_USER,
      'EX',
      60,
    );

    redis.getdel
      .mockResolvedValueOnce(EMPLOYEE_USER)
      .mockResolvedValueOnce(null);
    await expect(stream.consumeToken(issued.token)).resolves.toBe(
      EMPLOYEE_USER,
    );
    await expect(stream.consumeToken(issued.token)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('token berformat salah ditolak tanpa menyentuh Redis', async () => {
    const { stream, redis } = setupStream();
    await expect(stream.consumeToken('abc')).rejects.toThrow(
      UnauthorizedException,
    );
    expect(redis.getdel).not.toHaveBeenCalled();
  });

  it('stream: ready (jumlah belum dibaca), lalu hanya notifikasi milik user itu', async () => {
    const { stream, subscriber } = setupStream();

    const events$ = await stream.stream(EMPLOYEE_USER);
    const received = firstValueFrom(events$.pipe(take(2), toArray()));
    expect(subscriber.subscribe).toHaveBeenCalledWith('hris:notifications');
    // Pesan dari Redis: satu untuk user lain, satu untuk user ini.
    const onMessage = subscriber.on.mock.calls.find(
      ([event]) => event === 'message',
    )?.[1] as (channel: string, message: string) => void;
    await new Promise((resolve) => setImmediate(resolve));
    onMessage(
      'hris:notifications',
      JSON.stringify({ userId: 'user-lain', notification: { id: 'x' } }),
    );
    onMessage(
      'hris:notifications',
      JSON.stringify({
        userId: EMPLOYEE_USER,
        notification: { id: 'n-9', title: 'Halo' },
      }),
    );

    await expect(received).resolves.toEqual([
      { type: 'ready', data: { unreadCount: 3 } },
      { id: 'n-9', type: 'notification', data: { id: 'n-9', title: 'Halo' } },
    ]);
    await stream.onModuleDestroy();
  });

  it('subscribe gagal: 503, koneksi duplikat ditutup, percobaan berikutnya koneksi baru', async () => {
    const { stream, redis, subscriber } = setupStream();
    subscriber.subscribe.mockRejectedValueOnce(new Error('NOPERM'));

    await expect(stream.stream(EMPLOYEE_USER)).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(subscriber.disconnect).toHaveBeenCalledTimes(1);

    await expect(stream.stream(EMPLOYEE_USER)).resolves.toBeDefined();
    expect(redis.duplicate).toHaveBeenCalledTimes(2);
    expect(subscriber.disconnect).toHaveBeenCalledTimes(1);
    await stream.onModuleDestroy();
  });

  it('pesan pub/sub rusak diabaikan', () => {
    expect(parsePublished('bukan json')).toBeNull();
    expect(parsePublished(JSON.stringify({ userId: 'u' }))).toBeNull();
  });
});
