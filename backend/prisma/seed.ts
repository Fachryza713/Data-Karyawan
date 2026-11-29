/**
 * Seed data awal untuk development lokal: master organisasi, libur 2026,
 * akun demo, 30 karyawan fiktif, saldo cuti, serta struktur gaji dan
 * BPJS/asuransi contoh (lihat src/demo/base-seed.ts).
 * Jalankan dengan `npm run db:seed` (= `npx prisma db seed`).
 *
 * Idempotent dan tidak menghapus apa pun. Untuk data demo lengkap (riwayat
 * absensi, pengajuan, payroll, KPI) yang menghapus data lama, pakai
 * `npm run demo:reset` (butuh SEED_DEMO=true).
 *
 * Akun demo (password dari SEED_DEMO_PASSWORD, default BlueRose#2026):
 *   hr@bluerose.test        role HR
 *   karyawan@bluerose.test  role EMPLOYEE
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { toWibDateOnly } from '../src/common/validation/date-only.js';
import {
  baseSeedSummary,
  DEFAULT_DEMO_PASSWORD,
  seedBaseData,
} from '../src/demo/base-seed.js';
import { PrismaClient } from '../src/generated/prisma/client.js';

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'Seed membuat akun demo dengan password yang diketahui; tidak boleh dijalankan di production. ' +
        'Untuk demo publik pakai SEED_DEMO=true (npm run release / demo:reset).',
    );
  }
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL belum diisi (lihat .env.example).');
  }

  // PrismaClient polos (tanpa extension soft delete): seed perlu melihat
  // dan meng-upsert karyawan yang sudah dihapus juga.
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl }),
  });
  try {
    await seedBaseData(prisma, {
      demoPassword: process.env.SEED_DEMO_PASSWORD || DEFAULT_DEMO_PASSWORD,
      today: toWibDateOnly(new Date()),
    });
    console.info(`Seed selesai: ${await baseSeedSummary(prisma)}.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
