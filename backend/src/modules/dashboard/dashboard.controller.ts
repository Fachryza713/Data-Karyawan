import { Controller, Get } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AuthUser } from '../../common/auth/auth-user.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import { Role } from '../../generated/prisma/enums.js';
import { DashboardService } from './dashboard.service.js';
import {
  DashboardHrResponseDto,
  DashboardMeResponseDto,
} from './dto/dashboard.dto.js';
import { HrDashboardService } from './hr-dashboard.service.js';

@ApiTags('Dashboard')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ type: ErrorResponseDto })
@Controller('dashboard')
export class DashboardController {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly hrDashboard: HrDashboardService,
  ) {}

  @Get('me')
  @Roles(Role.EMPLOYEE, Role.HR)
  @ApiOperation({
    summary: 'Beranda saya',
    description:
      'Absen dan shift hari ini, izin WFH/dinas hari ini, saldo cuti, ' +
      'pengajuan menunggu, slip terakhir, jumlah manfaat aktif. Tidak berisi data KPI.',
  })
  @ApiOkResponse({ type: DashboardMeResponseDto })
  @ApiNotFoundResponse({
    description: 'Akun belum punya data karyawan',
    type: ErrorResponseDto,
  })
  me(@CurrentUser() user: AuthUser): Promise<DashboardMeResponseDto> {
    return this.dashboard.me(user.id);
  }

  @Get('hr')
  @Roles(Role.HR)
  @ApiOperation({
    summary: 'Beranda HR',
    description:
      'Karyawan aktif, departemen dan jabatan, kehadiran hari ini per status, ' +
      'pengajuan menunggu, payroll bulan berjalan, progres KPI periode aktif, ' +
      'dan daftar "perlu tindakan" urut tenggat. Cache Redis 60 detik, ' +
      'diinvalidasi saat ada absen, pengajuan/approval, atau perubahan payroll.',
  })
  @ApiOkResponse({ type: DashboardHrResponseDto })
  @ApiForbiddenResponse({ description: 'Bukan HR', type: ErrorResponseDto })
  hr(): Promise<DashboardHrResponseDto> {
    return this.hrDashboard.get();
  }
}
