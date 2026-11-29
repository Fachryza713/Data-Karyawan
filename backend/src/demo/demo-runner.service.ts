import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import type { Queue } from 'bullmq';
import type { Env } from '../config/env.validation.js';
import { PrismaClient } from '../generated/prisma/client.js';
import { PayslipPdfQueue } from '../modules/payroll/payslip-pdf.queue.js';
import { StorageService } from '../modules/storage/storage.service.js';
import { QueueNames } from '../queue/queue.constants.js';
import { DEFAULT_DEMO_PASSWORD } from './base-seed.js';
import { resetDemoDatabase } from './demo-reset.js';

/**
 * Tugas rilis dan data demo, dijalankan lewat src/demo/demo-cli.ts:
 *
 * - release (pre-deploy, setelah `prisma migrate deploy`): pasang CORS
 *   bucket jika S3_MANAGE_CORS=true, lalu isi data demo jika SEED_DEMO=true
 *   dan database masih kosong.
 * - reset (cron harian): jika SEED_DEMO=true, kosongkan antrean, file
 *   storage, dan database, lalu isi ulang data demo.
 *
 * Tanpa SEED_DEMO=true tidak ada data yang dihapus atau dibuat.
 */
@Injectable()
export class DemoRunner {
  private readonly logger = new Logger('Demo');

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly storage: StorageService,
    private readonly payslipQueue: PayslipPdfQueue,
    @InjectQueue(QueueNames.payslipPdf) private readonly pdfJobs: Queue,
    @InjectQueue(QueueNames.mail) private readonly mailJobs: Queue,
  ) {}

  async release(): Promise<void> {
    if (this.config.get('S3_MANAGE_CORS', { infer: true })) {
      const origin = new URL(this.config.get('FRONTEND_URL', { infer: true }))
        .origin;
      await this.storage.setCorsOrigins([origin]);
      this.logger.log(`CORS bucket: hanya ${origin}`);
    }
    if (!this.seedEnabled()) {
      return;
    }
    await this.withPrisma(async (prisma) => {
      const users = await prisma.user.count();
      if (users > 0) {
        this.logger.log(
          `Database sudah berisi ${users} akun: seed demo dilewati (reset harian lewat cron).`,
        );
        return;
      }
      await this.resetAll(prisma);
    });
  }

  async reset(): Promise<void> {
    if (!this.seedEnabled()) {
      return;
    }
    await this.withPrisma((prisma) => this.resetAll(prisma));
  }

  private seedEnabled(): boolean {
    if (this.config.get('SEED_DEMO', { infer: true })) {
      return true;
    }
    this.logger.log('SEED_DEMO bukan true: data demo tidak disentuh.');
    return false;
  }

  private async resetAll(prisma: PrismaClient): Promise<void> {
    // Job lama menunjuk slip/token yang akan dihapus.
    await Promise.all([
      this.pdfJobs.obliterate({ force: true }),
      this.mailJobs.obliterate({ force: true }),
    ]);
    const keys = await this.storage.listKeys();
    for (const key of keys) {
      await this.storage.delete(key);
    }

    const result = await resetDemoDatabase(prisma, {
      now: new Date(),
      demoPassword:
        this.config.get('SEED_DEMO_PASSWORD', { infer: true }) ??
        DEFAULT_DEMO_PASSWORD,
    });
    await this.payslipQueue.enqueue(
      result.payslipItemIds.map((itemId) => ({ itemId, notify: false })),
    );
    this.logger.log(
      `Data demo diisi ulang (${keys.length} file storage dihapus): ` +
        Object.entries(result.counts)
          .map(([name, count]) => `${count} ${name}`)
          .join(', ') +
        `; ${result.payslipItemIds.length} PDF slip diantrekan.`,
    );
  }

  /** PrismaClient polos: seed perlu melihat karyawan yang sudah dihapus. */
  private async withPrisma(
    run: (prisma: PrismaClient) => Promise<void>,
  ): Promise<void> {
    const prisma = new PrismaClient({
      adapter: new PrismaPg({
        connectionString: this.config.get('DATABASE_URL', { infer: true }),
      }),
    });
    try {
      await run(prisma);
    } finally {
      await prisma.$disconnect();
    }
  }
}
