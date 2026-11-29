import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

/**
 * Dijalankan sekali sebelum suite E2E. File ini dimuat Node langsung (bukan
 * lewat transform Jest), jadi tidak mengimpor modul proyek. Default URL di
 * bawah harus sama dengan test/e2e/setup-env.ts.
 *
 * 1. E2E_DATABASE_URL harus menunjuk database yang namanya mengandung "test"
 *    dan E2E_REDIS_URL tidak boleh Redis development (localhost:6379 db 0):
 *    suite mengosongkan seluruh isi keduanya sebelum setiap test.
 * 2. `prisma migrate deploy` membuat database jika belum ada, lalu menerapkan
 *    migrasi yang ada (tidak membuat migrasi baru), sama seperti production.
 */
const DEFAULT_DATABASE_URL =
  'postgresql://hris:hris@localhost:5433/hris_e2e_test';
const DEFAULT_REDIS_URL = 'redis://localhost:6380/0';

export default function globalSetup(): void {
  const databaseUrl = process.env.E2E_DATABASE_URL ?? DEFAULT_DATABASE_URL;
  const redisUrl = new URL(process.env.E2E_REDIS_URL ?? DEFAULT_REDIS_URL);

  const database = new URL(databaseUrl).pathname.replace(/^\//, '');
  if (!/test/i.test(database)) {
    throw new Error(
      `E2E_DATABASE_URL harus menunjuk database khusus test (nama mengandung "test"), bukan "${database}"`,
    );
  }
  const redisDb = Number(redisUrl.pathname.replace(/^\//, '') || '0');
  if ((redisUrl.port || '6379') === '6379' && redisDb === 0) {
    throw new Error(
      'E2E_REDIS_URL tidak boleh Redis development (port 6379 db 0): isinya dihapus setiap test. ' +
        'Pakai service redis-test (redis://localhost:6380/0) atau nomor database lain.',
    );
  }

  const prismaCli = createRequire(import.meta.url).resolve(
    'prisma/build/index.js',
  );
  execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: 'inherit',
  });
}
