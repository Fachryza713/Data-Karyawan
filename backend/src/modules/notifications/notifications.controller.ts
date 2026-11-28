import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  type MessageEvent,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Sse,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Observable } from 'rxjs';
import type { AuthUser } from '../../common/auth/auth-user.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import { Role } from '../../generated/prisma/enums.js';
import {
  ListNotificationsQueryDto,
  NotificationListResponseDto,
  NotificationResponseDto,
  ReadAllResponseDto,
  StreamQueryDto,
  StreamTokenResponseDto,
  UnreadCountResponseDto,
} from './dto/notification.dto.js';
import { NotificationStreamService } from './notification-stream.service.js';
import { NotificationsService } from './notifications.service.js';

/** Notifikasi milik akun yang login. User selalu dari JWT. */
@ApiTags('Notifikasi (saya)')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ type: ErrorResponseDto })
@Roles(Role.EMPLOYEE, Role.HR)
@Controller('notifications/me')
export class NotificationsController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly stream: NotificationStreamService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Daftar notifikasi saya (terbaru dulu)',
    description: '?unread=true untuk yang belum dibaca saja.',
  })
  @ApiOkResponse({ type: NotificationListResponseDto })
  @ApiBadRequestResponse({ type: ErrorResponseDto })
  list(
    @CurrentUser() user: AuthUser,
    @Query() query: ListNotificationsQueryDto,
  ): Promise<NotificationListResponseDto> {
    return this.notifications.list(user.id, query);
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'Jumlah notifikasi belum dibaca (badge lonceng)' })
  @ApiOkResponse({ type: UnreadCountResponseDto })
  async unreadCount(
    @CurrentUser() user: AuthUser,
  ): Promise<UnreadCountResponseDto> {
    return { count: await this.notifications.unreadCount(user.id) };
  }

  @Patch(':id/read')
  @ApiOperation({
    summary: 'Tandai satu notifikasi dibaca',
    description: 'Notifikasi milik orang lain = 404 dan tidak diubah.',
  })
  @ApiOkResponse({ type: NotificationResponseDto })
  @ApiBadRequestResponse({
    description: 'id bukan UUID',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  markRead(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<NotificationResponseDto> {
    return this.notifications.markRead(user.id, id);
  }

  @Post('read-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Tandai semua notifikasi saya dibaca' })
  @ApiOkResponse({ type: ReadAllResponseDto })
  markAllRead(@CurrentUser() user: AuthUser): Promise<ReadAllResponseDto> {
    return this.notifications.markAllRead(user.id);
  }

  @Post('stream-token')
  @ApiOperation({
    summary: 'Token sekali pakai untuk stream SSE (berlaku 60 detik)',
    description:
      'EventSource tidak bisa mengirim header Authorization. Buka ' +
      'GET /notifications/me/stream?token=<token> dalam 60 detik; token ' +
      'hangus setelah dipakai.',
  })
  @ApiCreatedResponse({ type: StreamTokenResponseDto })
  streamToken(@CurrentUser() user: AuthUser): Promise<StreamTokenResponseDto> {
    return this.stream.issueToken(user.id);
  }
}

/**
 * Stream SSE terpisah karena tidak memakai JWT di header (@Public): user
 * diambil dari token sekali pakai yang diterbitkan untuk JWT pemiliknya.
 */
@ApiTags('Notifikasi (saya)')
@Public()
@Controller('notifications/me')
export class NotificationStreamController {
  constructor(private readonly stream: NotificationStreamService) {}

  @Sse('stream')
  @ApiProduces('text/event-stream')
  @ApiOperation({
    summary: 'Stream notifikasi baru (Server-Sent Events)',
    description:
      'Event: `ready` { unreadCount } saat terhubung, `notification` ' +
      '(NotificationResponseDto) untuk setiap notifikasi baru, `ping` tiap ' +
      '25 detik. Berjalan lintas instance API lewat Redis pub/sub.',
  })
  @ApiOkResponse({ description: 'text/event-stream' })
  @ApiUnauthorizedResponse({
    description: 'Token tidak ada, salah, kedaluwarsa, atau sudah dipakai',
    type: ErrorResponseDto,
  })
  @ApiServiceUnavailableResponse({ type: ErrorResponseDto })
  async open(
    @Query() query: StreamQueryDto,
  ): Promise<Observable<MessageEvent>> {
    const userId = await this.stream.consumeToken(query.token);
    return this.stream.stream(userId);
  }
}
