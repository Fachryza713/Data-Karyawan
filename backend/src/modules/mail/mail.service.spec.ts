import { jest } from '@jest/globals';
import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.validation.js';
import { MailService } from './mail.service.js';

function createService(values: Record<string, unknown>) {
  const config = { get: (key: string) => values[key] };
  return new MailService(config as unknown as ConfigService<Env, true>);
}

const message = {
  to: 'karyawan@bluerose.test',
  subject: 'Atur ulang password',
  text: 'Buka https://hris.example/update-password?token=rahasia',
  html: '<a href="https://hris.example/update-password?token=rahasia">Atur</a>',
};

describe('MailService', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('MAIL_TRANSPORT=log: tidak membuka koneksi SMTP, hanya mencatat penerima dan subjek', async () => {
    const log = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    const service = createService({
      MAIL_TRANSPORT: 'log',
      MAIL_FROM: 'HRIS <no-reply@bluerose.test>',
    });

    await expect(service.send(message)).resolves.toBeUndefined();

    expect(log).toHaveBeenCalledTimes(1);
    const [line] = log.mock.calls[0] as [string];
    expect(line).toContain('karyawan@bluerose.test');
    expect(line).toContain('Atur ulang password');
    // Isi email berisi token reset: tidak boleh masuk log.
    expect(line).not.toContain('rahasia');
  });

  it('MAIL_TRANSPORT=smtp: memakai SMTP_HOST dan SMTP_PORT (465 = TLS langsung)', () => {
    const service = createService({
      MAIL_TRANSPORT: 'smtp',
      SMTP_HOST: 'smtp.example.test',
      SMTP_PORT: 465,
      MAIL_FROM: 'HRIS <no-reply@bluerose.test>',
    });
    const options = (
      service as unknown as {
        transporter: {
          options: { host: string; port: number; secure: boolean };
        };
      }
    ).transporter.options;

    expect(options).toMatchObject({
      host: 'smtp.example.test',
      port: 465,
      secure: true,
    });
  });
});
