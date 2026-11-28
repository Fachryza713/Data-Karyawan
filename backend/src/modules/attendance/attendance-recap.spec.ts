import { jest } from '@jest/globals';
import {
  ConflictException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { queryMock } from '../../../test/fixtures/employees.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { RedisLockService } from '../../redis/redis-lock.service.js';
import { AttendanceRecapJob } from './attendance-recap.job.js';
import {
  assertRecapPeriod,
  monthBounds,
  previousPeriod,
} from './attendance-recap.rules.js';
import {
  AttendanceRecapService,
  RECAP_CSV_HEADER,
} from './attendance-recap.service.js';

// Selasa 1 Desember 2026 01:00 WIB.
const NOW = new Date('2026-11-30T18:00:00.000Z');

function setup() {
  const client = {
    $executeRaw: jest
      .fn<(...args: unknown[]) => Promise<number>>()
      .mockResolvedValueOnce(28)
      .mockResolvedValueOnce(1),
    $transaction: jest.fn((fn: (tx: unknown) => Promise<unknown>) =>
      fn(client),
    ),
    attendanceMonthlyRecap: {
      findMany: queryMock().mockResolvedValue([
        {
          period: '2026-11',
          present: 19,
          late: 2,
          leave: 1,
          sick: 0,
          permit: 0,
          absent: 1,
          totalLateMinutes: 27,
          updatedAt: NOW,
          employee: {
            id: 'emp-1',
            nip: 'BRT-2024-0003',
            fullName: '=Raditya, "R"',
            department: { id: 'd', name: 'Teknologi Informasi' },
            position: { id: 'p', name: 'Frontend Developer' },
          },
        },
      ]),
      count: queryMock().mockResolvedValue(1),
    },
  };
  const lock = {
    acquire: jest.fn<RedisLockService['acquire']>().mockResolvedValue('token'),
    release: jest.fn<RedisLockService['release']>().mockResolvedValue(true),
  };
  const service = new AttendanceRecapService(
    { client } as unknown as PrismaService,
    lock as unknown as RedisLockService,
    { now: () => NOW },
  );
  return { service, client, lock };
}

/** Teks SQL dari panggilan $executeRaw (template literal). */
const sqlOf = (call: unknown[]) => (call[0] as string[]).join('?');

describe('aturan periode rekap', () => {
  it('batas bulan dan bulan sebelumnya (untuk job tanggal 1)', () => {
    expect(monthBounds('2026-11')).toEqual({
      start: '2026-11-01',
      end: '2026-11-30',
    });
    expect(monthBounds('2028-02')).toEqual({
      start: '2028-02-01',
      end: '2028-02-29',
    });
    expect(previousPeriod('2026-12-01')).toBe('2026-11');
    expect(previousPeriod('2027-01-01')).toBe('2026-12');
  });

  it('bulan berjalan boleh, bulan depan 422', () => {
    expect(() => assertRecapPeriod('2026-12', '2026-12-01')).not.toThrow();
    expect(() => assertRecapPeriod('2025-01', '2026-12-01')).not.toThrow();
    expect(() => assertRecapPeriod('2027-01', '2026-12-01')).toThrow(
      UnprocessableEntityException,
    );
  });
});

describe('AttendanceRecapService.rebuild', () => {
  it('lock per periode, satu INSERT ... SELECT ... GROUP BY ... ON CONFLICT, lalu hapus rekap basi', async () => {
    const { service, client, lock } = setup();

    await expect(service.rebuild('2026-11')).resolves.toEqual({
      period: '2026-11',
      employees: 28,
      removed: 1,
    });

    expect(lock.acquire).toHaveBeenCalledWith(
      'hris:lock:attendance-recap:2026-11',
      600_000,
    );
    const [upsert, cleanup] = client.$executeRaw.mock.calls;
    const sql = sqlOf(upsert);
    expect(sql).toMatch(/INSERT INTO "attendance_monthly_recaps"/);
    expect(sql).toMatch(/GROUP BY a\.employee_id/);
    expect(sql).toMatch(/ON CONFLICT \("employee_id", "period"\) DO UPDATE/);
    expect(upsert.slice(1)).toEqual(['2026-11', '2026-11-01', '2026-11-30']);
    expect(sqlOf(cleanup)).toMatch(/DELETE FROM attendance_monthly_recaps/);
    expect(lock.release).toHaveBeenCalledWith(
      'hris:lock:attendance-recap:2026-11',
      'token',
    );
  });

  it('lock dipegang pihak lain: 409; Redis mati: 503; query gagal tetap melepas lock', async () => {
    const busy = setup();
    busy.lock.acquire.mockResolvedValue(null);
    await expect(busy.service.rebuild('2026-11')).rejects.toThrow(
      ConflictException,
    );
    expect(busy.client.$executeRaw).not.toHaveBeenCalled();

    const down = setup();
    down.lock.acquire.mockRejectedValue(new Error('ECONNREFUSED'));
    await expect(down.service.rebuild('2026-11')).rejects.toThrow(
      ServiceUnavailableException,
    );

    const failing = setup();
    failing.client.$executeRaw.mockReset().mockRejectedValue(new Error('DB'));
    await expect(failing.service.rebuild('2026-11')).rejects.toThrow('DB');
    expect(failing.lock.release).toHaveBeenCalled();
  });

  it('bulan depan ditolak sebelum mengambil lock', async () => {
    const { service, lock } = setup();
    await expect(service.rebuild('2027-01')).rejects.toThrow(
      UnprocessableEntityException,
    );
    expect(lock.acquire).not.toHaveBeenCalled();
  });
});

describe('AttendanceRecapService: daftar dan CSV', () => {
  it('daftar per periode (+ departemen) dengan pagination', async () => {
    const { service, client } = setup();
    await expect(
      service.list({
        period: '2026-11',
        departmentId: 'd',
        page: 1,
        limit: 20,
      }),
    ).resolves.toMatchObject({
      meta: { total: 1 },
      data: [{ present: 19, late: 2 }],
    });
    expect(client.attendanceMonthlyRecap.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { period: '2026-11', employee: { departmentId: 'd' } },
      }),
    );
  });

  it('CSV: BOM, header, sel teks aman dari rumus dan kutip', async () => {
    const { service } = setup();
    const { filename, csv } = await service.exportCsv('2026-11');

    expect(filename).toBe('rekap_absensi_2026-11.csv');
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const lines = csv.slice(1).split('\r\n');
    expect(lines[0]).toBe(RECAP_CSV_HEADER.join(','));
    expect(lines[1]).toBe(
      `BRT-2024-0003,"'=Raditya, ""R""",Teknologi Informasi,Frontend Developer,2026-11,19,2,1,0,0,1,27`,
    );
  });
});

describe('AttendanceRecapJob', () => {
  it('tanggal 1: rekap bulan sebelumnya; lock dipegang = dilewati', async () => {
    const { service } = setup();
    const job = new AttendanceRecapJob(service, { now: () => NOW });
    const rebuild = jest.spyOn(service, 'rebuild');

    await job.handleCron();
    expect(rebuild).toHaveBeenCalledWith('2026-11');

    rebuild.mockRejectedValueOnce(new ConflictException('sibuk'));
    await expect(job.run('2026-11')).resolves.toEqual({
      ran: false,
      period: '2026-11',
      reason: 'locked',
    });
    rebuild.mockRejectedValueOnce(new Error('DB'));
    await expect(job.run('2026-11')).resolves.toMatchObject({
      reason: 'failed',
    });
  });
});
