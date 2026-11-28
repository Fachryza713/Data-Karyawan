import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import { Role } from '../../generated/prisma/enums.js';
import { AttendanceRecapService } from './attendance-recap.service.js';
import {
  AttendanceRecapPageDto,
  ListRecapsQueryDto,
  RecapPeriodParamDto,
  RecapRebuildResponseDto,
} from './dto/attendance-recap.dto.js';

/** Rekap absensi bulanan per karyawan. Hanya HR. */
@ApiTags('Absensi: rekap bulanan (HR)')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ type: ErrorResponseDto })
@ApiForbiddenResponse({ description: 'Bukan HR', type: ErrorResponseDto })
@Roles(Role.HR)
@Controller('attendance-recaps')
export class AttendanceRecapsController {
  constructor(private readonly recaps: AttendanceRecapService) {}

  @Get()
  @ApiOperation({
    summary: 'Rekap absensi satu bulan',
    description:
      'Dihitung job tanggal 1 pukul 01:00 WIB untuk bulan sebelumnya, atau ' +
      'lewat POST /attendance-recaps/:period/rebuild.',
  })
  @ApiOkResponse({ type: AttendanceRecapPageDto })
  @ApiBadRequestResponse({ type: ErrorResponseDto })
  list(@Query() query: ListRecapsQueryDto): Promise<AttendanceRecapPageDto> {
    return this.recaps.list(query);
  }

  @Post(':period/rebuild')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Hitung ulang rekap satu bulan',
    description:
      'Satu query agregasi (GROUP BY) + upsert, aman dijalankan ulang. ' +
      'Memakai lock Redis yang sama dengan job bulanan.',
  })
  @ApiOkResponse({ type: RecapRebuildResponseDto })
  @ApiBadRequestResponse({
    description: 'period bukan YYYY-MM',
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({
    description: 'Sedang dihitung',
    type: ErrorResponseDto,
  })
  @ApiUnprocessableEntityResponse({
    description: 'Bulan di masa depan',
    type: ErrorResponseDto,
  })
  @ApiServiceUnavailableResponse({
    description: 'Redis tidak tersedia',
    type: ErrorResponseDto,
  })
  rebuild(
    @Param() params: RecapPeriodParamDto,
  ): Promise<RecapRebuildResponseDto> {
    return this.recaps.rebuild(params.period);
  }

  @Get(':period/export')
  @ApiProduces('text/csv')
  @ApiOperation({ summary: 'Ekspor rekap satu bulan (CSV UTF-8 dengan BOM)' })
  @ApiOkResponse({
    description: 'File CSV',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiBadRequestResponse({ type: ErrorResponseDto })
  async export(@Param() params: RecapPeriodParamDto): Promise<StreamableFile> {
    const { filename, csv } = await this.recaps.exportCsv(params.period);
    return new StreamableFile(Buffer.from(csv, 'utf8'), {
      type: 'text/csv; charset=utf-8',
      disposition: `attachment; filename="${filename}"`,
    });
  }
}
