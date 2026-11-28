import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Clock } from '../../common/time/clock.js';
import {
  APP_TIME_ZONE,
  toWibDateOnly,
} from '../../common/validation/date-only.js';
import { AttendanceRecapService } from './attendance-recap.service.js';
import { previousPeriod, RECAP_CRON } from './attendance-recap.rules.js';

export type RecapJobRun =
  | { ran: true; period: string; employees: number }
  | { ran: false; period: string; reason: 'locked' | 'failed' };

/**
 * Tanggal 1 pukul 01:00 WIB: rekap absensi bulan sebelumnya. Lock Redis per
 * periode (di AttendanceRecapService) membuat hanya satu instance API yang
 * menghitung pada saat yang sama; hasilnya upsert, jadi dijalankan ulang
 * (instance lain, atau rebuild HR) tetap menghasilkan angka yang sama.
 */
@Injectable()
export class AttendanceRecapJob {
  private readonly logger = new Logger(AttendanceRecapJob.name);

  constructor(
    private readonly recaps: AttendanceRecapService,
    private readonly clock: Clock,
  ) {}

  @Cron(RECAP_CRON, {
    name: 'attendance-monthly-recap',
    timeZone: APP_TIME_ZONE,
  })
  async handleCron(): Promise<void> {
    await this.run(previousPeriod(toWibDateOnly(this.clock.now())));
  }

  async run(period: string): Promise<RecapJobRun> {
    try {
      const result = await this.recaps.rebuild(period);
      return { ran: true, period, employees: result.employees };
    } catch (error) {
      if (error instanceof ConflictException) {
        this.logger.log(
          `Rekap ${period} dilewati: sedang dihitung instance lain`,
        );
        return { ran: false, period, reason: 'locked' };
      }
      this.logger.error(
        `Rekap ${period} gagal`,
        error instanceof Error ? error.stack : String(error),
      );
      return { ran: false, period, reason: 'failed' };
    }
  }
}
