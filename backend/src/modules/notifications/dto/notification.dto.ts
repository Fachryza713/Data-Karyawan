import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsString } from 'class-validator';
import {
  PageMetaDto,
  PaginationQueryDto,
} from '../../../common/dto/pagination.dto.js';
import { NotificationType } from '../../../generated/prisma/enums.js';
import { SSE_TOKEN_TTL_SECONDS } from '../notifications.constants.js';

export class ListNotificationsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'true = hanya yang belum dibaca' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean({ message: 'unread harus true atau false' })
  unread?: boolean;
}

export class StreamQueryDto {
  @ApiProperty({
    description:
      'Token dari POST /notifications/me/stream-token (sekali pakai)',
  })
  @IsString({ message: 'token wajib diisi' })
  token: string;
}

export class NotificationResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: NotificationType })
  type: NotificationType;

  @ApiProperty({ example: 'Pengajuan WFH disetujui' })
  title: string;

  @ApiProperty({ type: String, nullable: true })
  body: string | null;

  @ApiProperty({ type: String, nullable: true, example: '/app/kehadiran' })
  link: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  readAt: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class NotificationListResponseDto {
  @ApiProperty({ type: [NotificationResponseDto] })
  data: NotificationResponseDto[];

  @ApiProperty({ type: PageMetaDto })
  meta: PageMetaDto;

  @ApiProperty({ example: 3, description: 'Semua notifikasi belum dibaca' })
  unreadCount: number;
}

export class UnreadCountResponseDto {
  @ApiProperty({ example: 3 })
  count: number;
}

export class ReadAllResponseDto {
  @ApiProperty({
    example: 3,
    description: 'Notifikasi yang baru ditandai dibaca',
  })
  updated: number;
}

export class StreamTokenResponseDto {
  @ApiProperty({
    description:
      'Token sekali pakai untuk GET /notifications/me/stream?token=... (EventSource tidak bisa mengirim header Authorization).',
  })
  token: string;

  @ApiProperty({ example: SSE_TOKEN_TTL_SECONDS })
  expiresIn: number;

  @ApiProperty({ type: String, format: 'date-time' })
  expiresAt: string;
}
