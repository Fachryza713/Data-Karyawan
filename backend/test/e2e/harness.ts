import { afterAll, afterEach, beforeAll, beforeEach } from '@jest/globals';
import { DiscoveryModule } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { NextFunction, Request, Response } from 'express';
import type { Redis } from 'ioredis';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { API_PREFIX, configureApp } from '../../src/app.setup.js';
import { Clock } from '../../src/common/time/clock.js';
import { REFRESH_COOKIE_NAME } from '../../src/modules/auth/auth.constants.js';
import type { AuthUserDto } from '../../src/modules/auth/dto/auth-response.dto.js';
import { MailQueue } from '../../src/modules/mail/mail.queue.js';
import { MailService } from '../../src/modules/mail/mail.service.js';
import { StorageService } from '../../src/modules/storage/storage.service.js';
import {
  type AppPrismaClient,
  PrismaService,
} from '../../src/prisma/prisma.service.js';
import { REDIS_CLIENT } from '../../src/redis/redis.constants.js';
import { InMemoryMailbox, InMemoryStorage, TestClock } from './fakes.js';
import {
  type AccountKey,
  E2E_PASSWORD,
  seedBaseline,
  type SeedData,
} from './seed.js';

/** Senin, hari kerja biasa (tidak ada hari libur di seed). */
export const E2E_NOW = '2026-12-07T08:00';

/** Tabel yang isinya dari migrasi (data referensi), tidak dikosongkan. */
const REFERENCE_TABLES = [
  '_prisma_migrations',
  'leave_types',
  'payroll_configs',
];

/** Field rahasia yang tidak boleh muncul di response apa pun. */
const SECRET_FIELD = /"(passwordHash|password_hash|tokenHash|token_hash)"/;

export type TestAgent = ReturnType<typeof request.agent>;

/** Agent supertest yang sudah login: header Authorization + cookie refresh. */
export type AuthedAgent = TestAgent & {
  accessToken: string;
  refreshToken: string;
  user: AuthUserDto;
};

export type SecretLeak = { method: string; url: string; body: string };

/** Path lengkap endpoint bisnis, contoh api('/employees/me'). */
export const api = (path: string) => `/${API_PREFIX}${path}`;

/** Nilai cookie refresh dari header Set-Cookie response. */
export function refreshCookieFrom(res: request.Response): string | undefined {
  const header = res.headers['set-cookie'] as unknown;
  const cookies = Array.isArray(header) ? (header as string[]) : [];
  const prefix = `${REFRESH_COOKIE_NAME}=`;
  const cookie = cookies.find((value) => value.startsWith(prefix));
  const value = cookie?.slice(prefix.length).split(';')[0];
  return value ? decodeURIComponent(value) : undefined;
}

/**
 * Aplikasi Nest utuh (AppModule + configureApp, sama dengan main.ts) di atas
 * PostgreSQL dan Redis khusus test. Yang diganti hanya: jam (TestClock),
 * storage S3 dan email (in-memory). Queue BullMQ memakai Redis test.
 */
export class E2eHarness {
  app!: NestExpressApplication;
  db!: AppPrismaClient;
  redis!: Redis;
  seed!: SeedData;
  readonly clock = new TestClock(new Date(`${E2E_NOW}:00+07:00`));
  readonly mail = new InMemoryMailbox();
  readonly storage = new InMemoryStorage();
  /** Response yang memuat field rahasia (diperiksa setelah setiap test). */
  readonly leaks: SecretLeak[] = [];
  private tables?: string[];

  async start(): Promise<void> {
    const moduleRef = await Test.createTestingModule({
      // DiscoveryModule: test keamanan membaca metadata semua route.
      imports: [AppModule, DiscoveryModule],
    })
      .overrideProvider(Clock)
      .useValue(this.clock)
      .overrideProvider(StorageService)
      .useValue(this.storage)
      .overrideProvider(MailService)
      .useValue(this.mail)
      .overrideProvider(MailQueue)
      .useValue(this.mail)
      .compile();

    this.app = moduleRef.createNestApplication<NestExpressApplication>({
      logger: false,
    });
    // Dipasang sebelum route mana pun: catat response yang membocorkan hash.
    this.app.use(this.captureSecretLeaks);
    configureApp(this.app);
    await this.app.init();
    this.db = this.app.get(PrismaService).client;
    this.redis = this.app.get<Redis>(REDIS_CLIENT);
  }

  async stop(): Promise<void> {
    await this.app?.close();
  }

  /** Kosongkan semua data (kecuali referensi) dan Redis, lalu seed ulang. */
  async reset(): Promise<void> {
    this.tables ??= await this.listTables();
    await this.db.$executeRawUnsafe(
      `TRUNCATE TABLE ${this.tables.join(', ')} RESTART IDENTITY CASCADE`,
    );
    await this.redis.flushdb();
    this.clock.reset();
    this.mail.clear();
    this.storage.clear();
    this.leaks.length = 0;
    this.seed = await seedBaseline(this.db);
  }

  http() {
    return request(this.app.getHttpServer());
  }

  /** Login akun seed lewat POST /auth/login (alur asli, bukan token palsu). */
  async loginAs(account: AccountKey): Promise<AuthedAgent> {
    const agent = request.agent(this.app.getHttpServer());
    const res = await agent
      .post(api('/auth/login'))
      .send({
        email: this.seed.accounts[account].email,
        password: E2E_PASSWORD,
      })
      .expect(200);
    const body = res.body as { accessToken: string; user: AuthUserDto };
    const refreshToken = refreshCookieFrom(res);
    if (!refreshToken) {
      throw new Error('Login tidak memasang cookie refresh token');
    }
    agent.set('Authorization', `Bearer ${body.accessToken}`);
    return Object.assign(agent, {
      accessToken: body.accessToken,
      refreshToken,
      user: body.user,
    });
  }

  private async listTables(): Promise<string[]> {
    const rows = await this.db.$queryRaw<Array<{ tablename: string }>>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public'`;
    return rows
      .map((row) => row.tablename)
      .filter((name) => !REFERENCE_TABLES.includes(name))
      .map((name) => `"public"."${name}"`);
  }

  private readonly captureSecretLeaks = (
    req: Request,
    res: Response,
    next: NextFunction,
  ): void => {
    const send = res.send.bind(res);
    res.send = (body?: unknown) => {
      const text =
        typeof body === 'string'
          ? body
          : Buffer.isBuffer(body)
            ? body.toString('utf8')
            : JSON.stringify(body ?? null);
      if (SECRET_FIELD.test(text)) {
        this.leaks.push({
          method: req.method,
          url: req.originalUrl,
          body: text.slice(0, 500),
        });
      }
      return send(body);
    };
    next();
  };
}

/**
 * Pasang siklus hidup standar di satu file spec: aplikasi dibuat sekali,
 * data di-reset sebelum setiap test, dan setiap test gagal jika ada response
 * yang memuat passwordHash/tokenHash.
 */
export function setupE2e(): E2eHarness {
  const harness = new E2eHarness();
  beforeAll(() => harness.start());
  afterAll(() => harness.stop());
  beforeEach(() => harness.reset());
  afterEach(() => {
    if (harness.leaks.length > 0) {
      throw new Error(
        `Response memuat field rahasia: ${JSON.stringify(harness.leaks)}`,
      );
    }
  });
  return harness;
}
