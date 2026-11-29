import type { StorageService } from '../storage/storage.service.js';
import type { AttachmentLinkDto } from './dto/leave-response.dto.js';
import { ATTACHMENT_URL_TTL_SECONDS } from './leave.constants.js';

/** Presigned GET lampiran pengajuan (bucket privat), berlaku 5 menit. */
export async function presignAttachment(
  storage: StorageService,
  key: string,
  now: Date,
): Promise<AttachmentLinkDto> {
  const url = await storage.createPresignedDownload(
    key,
    ATTACHMENT_URL_TTL_SECONDS,
  );
  const expiresAt = new Date(now.getTime() + ATTACHMENT_URL_TTL_SECONDS * 1000);
  return { url, expiresAt: expiresAt.toISOString() };
}
