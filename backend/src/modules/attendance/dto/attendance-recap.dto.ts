import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID, Matches } from 'class-validator';
import {
  PageMetaDto,
  PaginationQueryDto,
} from '../../../common/dto/pagination.dto.js';
import { NamedRefDto } from '../../../common/dto/named-ref.dto.js';
import { RECAP_PERIOD_PATTERN } from '../attendance-recap.rules.js';

const PERIOD_MESSAGE = 'period harus berformat YYYY-MM';

export class RecapPeriodParamDto {
  @ApiProperty({ example: '2026-11', pattern: RECAP_PERIOD_PATTERN.source })
  @Matches(RECAP_PERIOD_PATTERN, { message: PERIOD_MESSAGE })
  period: string;
}

export class ListRecapsQueryDto extends PaginationQueryDto {
  @ApiProperty({ example: '2026-11', pattern: RECAP_PERIOD_PATTERN.source })
  @Matches(RECAP_PERIOD_PATTERN, { message: PERIOD_MESSAGE })
  period: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'departmentId harus UUID' })
  departmentId?: string;
}

export class RecapEmployeeDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'BRT-2024-0003' })
  nip: string;

  @ApiProperty({ example: 'Raditya Pratama' })
  fullName: string;

  @ApiProperty({ type: NamedRefDto })
  department: NamedRefDto;

  @ApiProperty({ type: NamedRefDto })
  position: NamedRefDto;
}

export class AttendanceRecapDto {
  @ApiProperty({ example: '2026-11' })
  period: string;

  @ApiProperty({ type: RecapEmployeeDto })
  employee: RecapEmployeeDto;

  @ApiProperty({ example: 19, description: 'Hari dengan absen masuk' })
  present: number;

  @ApiProperty({
    example: 2,
    description: 'Hari absen masuk dengan menit terlambat > 0',
  })
  late: number;

  @ApiProperty({ example: 1, description: 'Cuti' })
  leave: number;

  @ApiProperty({ example: 0 })
  sick: number;

  @ApiProperty({ example: 0, description: 'Izin' })
  permit: number;

  @ApiProperty({ example: 0, description: 'Alpa' })
  absent: number;

  @ApiProperty({ example: 27 })
  totalLateMinutes: number;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: string;
}

export class AttendanceRecapPageDto {
  @ApiProperty({ type: [AttendanceRecapDto] })
  data: AttendanceRecapDto[];

  @ApiProperty({ type: PageMetaDto })
  meta: PageMetaDto;
}

export class RecapRebuildResponseDto {
  @ApiProperty({ example: '2026-11' })
  period: string;

  @ApiProperty({
    example: 28,
    description: 'Karyawan yang direkap (baris upsert)',
  })
  employees: number;

  @ApiProperty({
    example: 0,
    description: 'Rekap lama tanpa absensi yang dihapus',
  })
  removed: number;
}
