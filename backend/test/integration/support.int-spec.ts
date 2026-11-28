import { jest } from '@jest/globals';
import { NotFoundException } from '@nestjs/common';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { Test, type TestingModule } from '@nestjs/testing';
import { AppEvents } from '../../src/common/events/app-events.js';
import { DomainEvents } from '../../src/common/events/domain-events.js';
import { Clock } from '../../src/common/time/clock.js';
import { Prisma } from '../../src/generated/prisma/client.js';
import { parseDateOnly } from '../../src/common/validation/date-only.js';
import { AttendanceRecapService } from '../../src/modules/attendance/attendance-recap.service.js';
import { NotificationsListener } from '../../src/modules/notifications/notifications.listener.js';
import { NotificationsService } from '../../src/modules/notifications/notifications.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import type { RedisLockService } from '../../src/redis/redis-lock.service.js';
import { REDIS_CLIENT } from '../../src/redis/redis.constants.js';
import { IntegrationFixtures } from './fixtures.js';

/**
 * PostgreSQL asli: angka rekap absensi dari satu query agregasi (GROUP BY)
 * untuk data contoh, upsert aman diulang; event internal membuat notifikasi
 * untuk penerima yang benar; user tidak bisa menandai notifikasi orang lain.
 */
describe('Rekap absensi dan notifikasi (integration, PostgreSQL asli)', () => {
  const fx = new IntegrationFixtures();
  const clock = { now: () => new Date('2026-11-28T03:00:00.000Z') };
  const lock = {
    acquire: () => Promise.resolve('token'),
    release: () => Promise.resolve(true),
  } as unknown as RedisLockService;

  let recaps: AttendanceRecapService;
  let alice: { id: string; userId: string };
  let budi: { id: string; userId: string };

  beforeAll(async () => {
    recaps = new AttendanceRecapService(fx.prisma, lock, clock);
    await fx.createOrg();
    alice = await fx.createEmployee({ fullName: `Alice ${fx.run}` });
    budi = await fx.createEmployee({ fullName: `Budi ${fx.run}` });
  });

  afterAll(async () => {
    await fx.cleanup();
  });

  describe('rekap absensi bulanan', () => {
    const at = (date: string, time: string) =>
      new Date(`${date}T${time}+07:00`);

    beforeAll(async () => {
      const row = (
        employeeId: string,
        date: string,
        status:
          | 'ON_TIME'
          | 'LATE'
          | 'EARLY_LEAVE'
          | 'LEAVE'
          | 'SICK'
          | 'PERMIT'
          | 'ABSENT',
        lateMinutes = 0,
      ) => ({
        employeeId,
        date: parseDateOnly(date),
        status,
        lateMinutes,
        ...(['ON_TIME', 'LATE', 'EARLY_LEAVE'].includes(status)
          ? {
              clockInAt: at(date, '08:30:00'),
              clockInLat: new Prisma.Decimal('-6.224889'),
              clockInLng: new Prisma.Decimal('106.809889'),
              clockInDistanceM: 3,
              clockInAccuracyM: new Prisma.Decimal('10'),
              mode: 'OFFICE' as const,
            }
          : {}),
        // Pulang cepat selalu punya data absen pulang (CHECK constraint).
        ...(status === 'EARLY_LEAVE'
          ? {
              clockOutAt: at(date, '15:00:00'),
              clockOutLat: new Prisma.Decimal('-6.224889'),
              clockOutLng: new Prisma.Decimal('106.809889'),
              clockOutDistanceM: 3,
              clockOutAccuracyM: new Prisma.Decimal('10'),
            }
          : {}),
      });
      await fx.client.attendance.createMany({
        data: [
          // Oktober 2026 - Alice
          row(alice.id, '2026-10-01', 'ON_TIME'),
          row(alice.id, '2026-10-02', 'LATE', 12),
          // Terlambat lalu pulang cepat: tetap hadir dan tetap terlambat.
          row(alice.id, '2026-10-05', 'EARLY_LEAVE', 7),
          row(alice.id, '2026-10-06', 'LEAVE'),
          row(alice.id, '2026-10-07', 'SICK'),
          row(alice.id, '2026-10-08', 'PERMIT'),
          row(alice.id, '2026-10-09', 'ABSENT'),
          row(alice.id, '2026-10-12', 'ON_TIME'),
          // Di luar Oktober: tidak ikut.
          row(alice.id, '2026-09-30', 'LATE', 30),
          row(alice.id, '2026-11-02', 'LATE', 45),
          // Oktober 2026 - Budi
          row(budi.id, '2026-10-30', 'ABSENT'),
          row(budi.id, '2026-10-31', 'ON_TIME'),
        ],
      });
    });

    const ours = () =>
      fx.client.attendanceMonthlyRecap.findMany({
        where: { period: '2026-10', employeeId: { in: [alice.id, budi.id] } },
        orderBy: { employee: { fullName: 'asc' } },
        select: {
          employeeId: true,
          present: true,
          late: true,
          leave: true,
          sick: true,
          permit: true,
          absent: true,
          totalLateMinutes: true,
        },
      });

    const expected = () => [
      {
        employeeId: alice.id,
        present: 4,
        late: 2,
        leave: 1,
        sick: 1,
        permit: 1,
        absent: 1,
        totalLateMinutes: 19,
      },
      {
        employeeId: budi.id,
        present: 1,
        late: 0,
        leave: 0,
        sick: 0,
        permit: 0,
        absent: 1,
        totalLateMinutes: 0,
      },
    ];

    it('angka rekap sesuai data contoh', async () => {
      const result = await recaps.rebuild('2026-10');

      expect(result.employees).toBeGreaterThanOrEqual(2);
      await expect(ours()).resolves.toEqual(expected());
    });

    it('dijalankan ulang: angka sama, tetap satu baris per karyawan per bulan', async () => {
      await recaps.rebuild('2026-10');
      await recaps.rebuild('2026-10');

      await expect(ours()).resolves.toEqual(expected());
      expect(
        await fx.client.attendanceMonthlyRecap.count({
          where: { period: '2026-10', employeeId: alice.id },
        }),
      ).toBe(1);
    });

    it('absensi dikoreksi lalu rebuild: angka ikut berubah; tanpa absensi = rekap dihapus', async () => {
      await fx.client.attendance.updateMany({
        where: { employeeId: alice.id, date: parseDateOnly('2026-10-09') },
        data: { status: 'SICK' },
      });
      await fx.client.attendance.deleteMany({ where: { employeeId: budi.id } });

      const result = await recaps.rebuild('2026-10');

      expect(result.removed).toBeGreaterThanOrEqual(1);
      await expect(ours()).resolves.toEqual([
        { ...expected()[0], sick: 2, absent: 0 },
      ]);
      const page = await recaps.list({
        period: '2026-10',
        page: 1,
        limit: 100,
      });
      expect(page.data.find((r) => r.employee.id === alice.id)).toMatchObject({
        present: 4,
        late: 2,
        totalLateMinutes: 19,
      });
    });
  });

  describe('notifikasi dari event internal', () => {
    let moduleRef: TestingModule;
    let events: DomainEvents;
    let notifications: NotificationsService;
    let hr1: string;
    let hr2: string;
    const publish = jest.fn(() => Promise.resolve(1));

    beforeAll(async () => {
      hr1 = await fx.createUser('HR');
      hr2 = await fx.createUser('HR');
      moduleRef = await Test.createTestingModule({
        imports: [EventEmitterModule.forRoot()],
        providers: [
          DomainEvents,
          NotificationsListener,
          NotificationsService,
          { provide: Clock, useValue: clock },
          { provide: PrismaService, useValue: fx.prisma },
          { provide: REDIS_CLIENT, useValue: { publish } },
        ],
      }).compile();
      await moduleRef.init();
      events = moduleRef.get(DomainEvents);
      notifications = moduleRef.get(NotificationsService);
    });

    afterAll(async () => {
      await moduleRef.close();
    });

    /** Listener async: tunggu sampai notifikasi tersimpan. */
    async function waitFor(userIds: string[], count: number) {
      for (let i = 0; i < 50; i++) {
        const rows = await fx.client.notification.findMany({
          where: { userId: { in: userIds } },
          orderBy: { createdAt: 'asc' },
        });
        if (rows.length >= count) {
          return rows;
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error('Notifikasi tidak dibuat');
    }

    it('pengajuan karyawan -> semua HR aktif; keputusan -> hanya karyawan; dipublish ke Redis', async () => {
      events.emit(AppEvents.leaveRequestSubmitted, {
        requestId: 'req-int',
        employeeUserId: alice.userId,
        employeeName: `Alice ${fx.run}`,
        kind: 'WFH',
        leaveTypeName: null,
        startDate: '2026-12-01',
        endDate: '2026-12-01',
      });
      const toHr = await waitFor([hr1, hr2], 2);
      expect(toHr.map((n) => [n.userId, n.type, n.title]).sort()).toEqual(
        [
          [hr1, 'LEAVE_REQUEST_SUBMITTED', `Alice ${fx.run} mengajukan WFH`],
          [hr2, 'LEAVE_REQUEST_SUBMITTED', `Alice ${fx.run} mengajukan WFH`],
        ].sort(),
      );
      expect(
        await fx.client.notification.count({ where: { userId: alice.userId } }),
      ).toBe(0);
      expect(publish).toHaveBeenCalled();

      events.emit(AppEvents.leaveRequestReviewed, {
        requestId: 'req-int',
        employeeUserId: alice.userId,
        kind: 'WFH',
        leaveTypeName: null,
        status: 'APPROVED',
        startDate: '2026-12-01',
        endDate: '2026-12-01',
        reviewNote: null,
      });
      const [toAlice] = await waitFor([alice.userId], 1);
      expect(toAlice).toMatchObject({
        type: 'LEAVE_REQUEST_REVIEWED',
        title: 'Pengajuan WFH disetujui',
        link: '/app/kehadiran',
      });
      expect(
        await fx.client.notification.count({
          where: { userId: { in: [hr1, hr2] } },
        }),
      ).toBe(2);
    });

    it('HR yang mengajukan tidak menerima notifikasi pengajuannya sendiri', async () => {
      await fx.client.notification.deleteMany({
        where: { userId: { in: [hr1, hr2] } },
      });
      events.emit(AppEvents.leaveRequestSubmitted, {
        requestId: 'req-hr',
        employeeUserId: hr1,
        employeeName: 'HR Satu',
        kind: 'LEAVE',
        leaveTypeName: 'Cuti tahunan',
        startDate: '2026-12-10',
        endDate: '2026-12-11',
      });
      const rows = await waitFor([hr1, hr2], 1);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(rows.map((n) => n.userId)).toEqual([hr2]);
      expect(
        await fx.client.notification.count({ where: { userId: hr1 } }),
      ).toBe(0);
    });

    it('user tidak bisa menandai notifikasi milik orang lain (404, tidak berubah)', async () => {
      const [mine] = await fx.client.notification.findMany({
        where: { userId: alice.userId },
      });

      await expect(
        notifications.markRead(budi.userId, mine.id),
      ).rejects.toBeInstanceOf(NotFoundException);
      const untouched = await fx.client.notification.findUniqueOrThrow({
        where: { id: mine.id },
      });
      expect(untouched.readAt).toBeNull();
      await expect(notifications.markAllRead(budi.userId)).resolves.toEqual({
        updated: 0,
      });
      expect(
        (
          await fx.client.notification.findUniqueOrThrow({
            where: { id: mine.id },
          })
        ).readAt,
      ).toBeNull();

      const read = await notifications.markRead(alice.userId, mine.id);
      expect(read.readAt).toBe(clock.now().toISOString());
      await expect(notifications.unreadCount(alice.userId)).resolves.toBe(0);
    });
  });
});
