import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport, type Transporter } from 'nodemailer';
import type { Env } from '../../config/env.validation.js';

export type MailMessage = {
  to: string;
  subject: string;
  text: string;
  html: string;
};

/**
 * Kirim email lewat SMTP (Mailpit di lokal, UI http://localhost:8025).
 * Koneksi dibuka saat mengirim, jadi aplikasi tetap bisa start tanpa SMTP.
 *
 * MAIL_TRANSPORT=log (demo publik): email dirender oleh jsonTransport
 * nodemailer tetapi tidak dikirim. Yang dicatat hanya penerima dan subjek;
 * isi tidak, karena berisi link reset password/undangan yang bisa dipakai.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: Transporter;
  private readonly from: string;
  private readonly logOnly: boolean;

  constructor(config: ConfigService<Env, true>) {
    this.logOnly = config.get('MAIL_TRANSPORT', { infer: true }) === 'log';
    if (this.logOnly) {
      this.transporter = createTransport({ jsonTransport: true });
    } else {
      // Env schema mewajibkan keduanya saat MAIL_TRANSPORT=smtp.
      const port = config.get('SMTP_PORT', { infer: true })!;
      this.transporter = createTransport({
        host: config.get('SMTP_HOST', { infer: true }),
        port,
        secure: port === 465,
      });
    }
    this.from = config.get('MAIL_FROM', { infer: true });
  }

  async send(message: MailMessage): Promise<void> {
    await this.transporter.sendMail({ from: this.from, ...message });
    if (this.logOnly) {
      this.logger.log(
        `Email tidak dikirim (MAIL_TRANSPORT=log): ke ${message.to}, subjek "${message.subject}"`,
      );
    }
  }
}
