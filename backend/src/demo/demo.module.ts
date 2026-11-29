import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import { validateEnv, type Env } from '../config/env.validation.js';
import { buildLoggerParams } from '../config/logger.config.js';
import { PayslipPdfQueue } from '../modules/payroll/payslip-pdf.queue.js';
import { StorageModule } from '../modules/storage/storage.module.js';
import { QueueModule } from '../queue/queue.module.js';
import { DemoRunner } from './demo-runner.service.js';

/**
 * Konteks Nest untuk demo-cli.ts (tanpa HTTP, controller, atau job
 * terjadwal). Env divalidasi dengan skema yang sama dengan API dan worker.
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: validateEnv,
    }),
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        buildLoggerParams(config),
    }),
    QueueModule,
    StorageModule,
  ],
  providers: [PayslipPdfQueue, DemoRunner],
})
export class DemoModule {}
