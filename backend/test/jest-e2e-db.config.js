/**
 * E2E dengan PostgreSQL dan Redis asli (test/e2e/**\/*.e2e-spec.ts): HTTP
 * lewat supertest ke AppModule utuh, storage S3 dan email in-memory.
 *
 *   docker compose --profile test up -d postgres-test redis-test
 *   npm run test:e2e:db
 *
 * Default: postgresql://hris:hris@localhost:5433/hris_e2e_test dan
 * redis://localhost:6380/0; ganti lewat E2E_DATABASE_URL / E2E_REDIS_URL.
 * globalSetup membuat database jika belum ada lalu `prisma migrate deploy`.
 * Setiap test mulai dari data kosong + seed minimal (test/e2e/seed.ts).
 *
 * @type {import('jest').Config}
 */
export default {
  rootDir: '..',
  testEnvironment: 'node',
  testRegex: 'test/e2e/.*\\.e2e-spec\\.ts$',
  moduleFileExtensions: ['ts', 'js', 'json'],
  extensionsToTreatAsEsm: ['.ts'],
  moduleNameMapper: {
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
  transform: {
    '^.+\\.ts$': ['ts-jest', { useESM: true }],
  },
  setupFiles: [
    '<rootDir>/test/setup-env.ts',
    '<rootDir>/test/e2e/setup-env.ts',
    '<rootDir>/test/preload-cjs.ts',
  ],
  globalSetup: '<rootDir>/test/e2e/global-setup.ts',
  // Satu file per waktu: semua test memakai database dan Redis yang sama.
  maxWorkers: 1,
  testTimeout: 30_000,
};
