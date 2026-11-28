import { jest } from '@jest/globals';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { REDIS_CLIENT } from '../src/redis/redis.module.js';
import { IDS } from './fixtures/employees.js';
import { withFakeQueues } from './fixtures/queue.js';

/**
 * Wiring fitur pendukung frontend: notifikasi (/me dari JWT, SSE dengan
 * token sekali pakai), dashboard, dan rekap absensi (HR). Database dan
 * Redis di-mock; aturan bisnis diuji di unit/integration test.
 */
describe('Notifikasi, dashboard, rekap (e2e)', () => {
  let app: NestExpressApplication;
  let employeeToken: string;
  let hrToken: string;

  const HR_USER = '0196b0c4-7c2a-7d3e-9a51-2f7a4c1d9e99';
  const NOTIF = '0196b0c4-7c2a-7d3e-9a51-2f7a4c1d9f50';
  const updateMany = jest.fn<(args: unknown) => Promise<unknown>>();
  const findFirst = jest.fn<(args: unknown) => Promise<unknown>>();
  const redis = {
    ping: jest.fn(),
    status: 'end',
    disconnect: jest.fn(),
    set: jest.fn(() => Promise.resolve('OK')),
    getdel: jest.fn(() => Promise.resolve(null)),
  };

  beforeAll(async () => {
    const client = {
      $connect: jest.fn(),
      $disconnect: jest.fn(),
      notification: {
        updateMany,
        findFirst,
        findMany: jest.fn(() => Promise.resolve([])),
        count: jest.fn(() => Promise.resolve(0)),
      },
    };
    const moduleRef = await withFakeQueues(
      Test.createTestingModule({ imports: [AppModule] }),
    )
      .overrideProvider(PrismaService)
      .useValue({ client })
      .overrideProvider(REDIS_CLIENT)
      .useValue(redis)
      .compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();

    const jwt = app.get(JwtService, { strict: false });
    employeeToken = await jwt.signAsync({
      sub: IDS.user,
      role: 'EMPLOYEE',
      employeeId: IDS.employee,
    });
    hrToken = await jwt.signAsync({
      sub: HR_USER,
      role: 'HR',
      employeeId: null,
    });
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    updateMany.mockReset().mockResolvedValue({ count: 0 });
    findFirst.mockReset().mockResolvedValue(null);
    redis.set.mockClear();
  });

  const http = () => request(app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  it('Swagger mendokumentasikan semua endpoint baru', async () => {
    const res = await http().get('/docs-json').expect(200);
    const paths = Object.keys((res.body as { paths: object }).paths);
    expect(paths).toEqual(
      expect.arrayContaining([
        '/api/v1/notifications/me',
        '/api/v1/notifications/me/unread-count',
        '/api/v1/notifications/me/{id}/read',
        '/api/v1/notifications/me/read-all',
        '/api/v1/notifications/me/stream-token',
        '/api/v1/notifications/me/stream',
        '/api/v1/dashboard/me',
        '/api/v1/dashboard/hr',
        '/api/v1/attendance-recaps',
        '/api/v1/attendance-recaps/{period}/rebuild',
        '/api/v1/attendance-recaps/{period}/export',
      ]),
    );
  });

  it('skema /dashboard/me tidak punya field KPI', async () => {
    const res = await http().get('/docs-json').expect(200);
    const schemas = (
      res.body as {
        components: { schemas: Record<string, { properties?: object }> };
      }
    ).components.schemas;
    const meSchemas = Object.entries(schemas).filter(
      ([name]) =>
        name.startsWith('Dashboard') && !name.startsWith('DashboardHr'),
    );
    expect(meSchemas.map(([name]) => name)).toContain('DashboardMeResponseDto');
    for (const [, schema] of meSchemas) {
      expect(Object.keys(schema.properties ?? {}).join(',')).not.toMatch(
        /kpi|grade|score/i,
      );
    }
  });

  it.each([
    ['get', '/api/v1/dashboard/hr'],
    ['get', '/api/v1/attendance-recaps?period=2026-11'],
    ['post', '/api/v1/attendance-recaps/2026-11/rebuild'],
    ['get', '/api/v1/attendance-recaps/2026-11/export'],
  ] as const)('%s %s sebagai karyawan -> 403', async (method, path) => {
    await http()[method](path).set(as(employeeToken)).expect(403);
  });

  it.each([
    ['get', '/api/v1/notifications/me'],
    ['get', '/api/v1/notifications/me/unread-count'],
    ['post', '/api/v1/notifications/me/read-all'],
    ['post', '/api/v1/notifications/me/stream-token'],
    ['get', '/api/v1/dashboard/me'],
  ] as const)('%s %s tanpa token -> 401', async (method, path) => {
    await http()[method](path).expect(401);
  });

  it('tandai dibaca: user dari JWT selalu ikut di filter; milik orang lain -> 404', async () => {
    await http()
      .patch(`/api/v1/notifications/me/${NOTIF}/read`)
      .set(as(employeeToken))
      .expect(404);

    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: NOTIF, userId: IDS.user, readAt: null },
      }),
    );
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: NOTIF, userId: IDS.user } }),
    );
    await http()
      .patch('/api/v1/notifications/me/bukan-uuid/read')
      .set(as(employeeToken))
      .expect(400);
  });

  it('stream-token untuk JWT pemiliknya; stream tanpa/dengan token salah -> 401', async () => {
    const res = await http()
      .post('/api/v1/notifications/me/stream-token')
      .set(as(employeeToken))
      .expect(201);
    expect(res.body).toMatchObject({
      token: expect.any(String),
      expiresIn: 60,
    });
    expect(redis.set).toHaveBeenCalledWith(
      `hris:sse-token:${res.body.token}`,
      IDS.user,
      'EX',
      60,
    );

    await http().get('/api/v1/notifications/me/stream').expect(400);
    await http().get('/api/v1/notifications/me/stream?token=salah').expect(401);
    // Format benar tapi tidak ada di Redis (kedaluwarsa/sudah dipakai).
    await http()
      .get(`/api/v1/notifications/me/stream?token=${'a'.repeat(43)}`)
      .expect(401);
    // JWT di header tidak menggantikan token stream.
    await http()
      .get(`/api/v1/notifications/me/stream?token=${'a'.repeat(43)}`)
      .set(as(employeeToken))
      .expect(401);
  });

  it('period rekap harus YYYY-MM (400)', async () => {
    await http()
      .post('/api/v1/attendance-recaps/2026-13/rebuild')
      .set(as(hrToken))
      .expect(400);
    await http().get('/api/v1/attendance-recaps').set(as(hrToken)).expect(400);
  });
});
