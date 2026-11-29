import { jest } from '@jest/globals';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { withFakeQueues } from './fixtures/queue.js';

/**
 * TRUST_PROXY=2 (Vercel rewrite + edge Railway): rate limit login dihitung
 * per IP klien + email. Semua request datang dari proxy, jadi IP klien
 * diambil dari X-Forwarded-For, dua hop dari socket. Kasus default
 * (X-Forwarded-For diabaikan) ada di auth.e2e-spec.ts.
 *
 * ConfigModule membaca env saat AppModule di-import, jadi env diisi dulu
 * lalu modul aplikasi di-import dinamis.
 */
describe('TRUST_PROXY=2 (e2e)', () => {
  let app: NestExpressApplication;
  const throttleEval = jest.fn<(...args: unknown[]) => Promise<unknown>>();

  beforeAll(async () => {
    process.env.TRUST_PROXY = '2';
    const { AppModule } = await import('../src/app.module.js');
    const { configureApp } = await import('../src/app.setup.js');
    const { PrismaService } = await import('../src/prisma/prisma.service.js');
    const { REDIS_CLIENT } = await import('../src/redis/redis.module.js');

    const moduleRef = await withFakeQueues(
      Test.createTestingModule({ imports: [AppModule] }),
    )
      .overrideProvider(PrismaService)
      .useValue({
        client: {
          $connect: jest.fn(),
          $disconnect: jest.fn(),
          user: { findUnique: jest.fn(() => Promise.resolve(null)) },
          // Login gagal dicatat di audit log.
          auditLog: { create: jest.fn(() => Promise.resolve({})) },
        },
      })
      .overrideProvider(REDIS_CLIENT)
      .useValue({
        eval: throttleEval,
        ping: jest.fn(),
        status: 'end',
        disconnect: jest.fn(),
      })
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    delete process.env.TRUST_PROXY;
  });

  beforeEach(() => {
    throttleEval.mockReset().mockResolvedValue([1, 60_000, 0, 0]);
  });

  /** Key throttler login untuk satu request dengan X-Forwarded-For. */
  async function throttleKey(forwardedFor: string): Promise<unknown> {
    throttleEval.mockClear();
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', forwardedFor)
      .send({ email: 'hr@bluerose.test', password: 'password-salah-1' })
      .expect(401);
    expect(throttleEval).toHaveBeenCalledTimes(1);
    return throttleEval.mock.calls[0][2];
  }

  it('klien berbeda di belakang proxy yang sama punya kuota sendiri', async () => {
    // "<IP klien>, <IP egress Vercel>", socket = edge Railway.
    const first = await throttleKey('198.51.100.7, 10.1.0.1');

    expect(await throttleKey('198.51.100.7, 10.1.0.2')).toBe(first);
    expect(await throttleKey('203.0.113.9, 10.1.0.1')).not.toBe(first);
  });
});
