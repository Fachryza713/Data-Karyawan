// Dijalankan setelah test/setup-env.ts: env dasar test, ditambah database
// dan Redis khusus E2E. Default harus sama dengan test/e2e/global-setup.ts.
process.env.DATABASE_URL =
  process.env.E2E_DATABASE_URL ??
  'postgresql://hris:hris@localhost:5433/hris_e2e_test';
process.env.REDIS_URL = process.env.E2E_REDIS_URL ?? 'redis://localhost:6380/0';
