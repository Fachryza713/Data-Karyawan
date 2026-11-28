import { Module } from '@nestjs/common';
import { Clock } from '../../common/time/clock.js';
import { AttendanceModule } from '../attendance/attendance.module.js';
import { KpiModule } from '../kpi/kpi.module.js';
import { LeaveModule } from '../leave/leave.module.js';
import { SettingsModule } from '../settings/settings.module.js';
import { DashboardCacheListener } from './dashboard-cache.listener.js';
import { DashboardController } from './dashboard.controller.js';
import { DashboardService } from './dashboard.service.js';
import { HrDashboardService } from './hr-dashboard.service.js';

/** Beranda karyawan dan HR (pengganti RPC my_dashboard dan hr_dashboard). */
@Module({
  imports: [SettingsModule, LeaveModule, AttendanceModule, KpiModule],
  controllers: [DashboardController],
  providers: [
    DashboardService,
    HrDashboardService,
    DashboardCacheListener,
    Clock,
  ],
})
export class DashboardModule {}
