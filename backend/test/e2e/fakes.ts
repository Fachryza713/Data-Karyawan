import type { MailMessage } from '../../src/modules/mail/mail.service.js';
import type {
  PresignedUpload,
  StoredObject,
} from '../../src/modules/storage/storage.service.js';

/**
 * Jam yang bisa diatur test. Menggantikan Clock di semua modul, jadi aturan
 * absen, cuti, dan payroll memakai "hari ini" yang sama setiap run (tidak
 * bergantung tanggal CI dijalankan).
 */
export class TestClock {
  private current: Date;

  constructor(private readonly initial: Date) {
    this.current = initial;
  }

  now(): Date {
    return new Date(this.current);
  }

  /** Waktu WIB, contoh set('2026-12-07T08:00'). */
  set(wib: string): void {
    this.current = new Date(`${wib}:00+07:00`);
  }

  reset(): void {
    this.current = this.initial;
  }
}

/**
 * Pengganti MailService (kirim langsung) dan MailQueue (antre ke worker):
 * email cukup disimpan di memori supaya test bisa membacanya.
 */
export class InMemoryMailbox {
  readonly sent: MailMessage[] = [];

  send(message: MailMessage): Promise<void> {
    this.sent.push(message);
    return Promise.resolve();
  }

  enqueue(message: MailMessage): Promise<void> {
    return this.send(message);
  }

  clear(): void {
    this.sent.length = 0;
  }
}

const FAKE_STORAGE_URL = 'http://fake-storage.test';

/** Pengganti StorageService (S3/MinIO): object disimpan di Map. */
export class InMemoryStorage {
  readonly objects = new Map<
    string,
    { body: Uint8Array; contentType: string }
  >();

  createPresignedUpload(
    key: string,
    contentType: string,
    maxBytes: number,
  ): Promise<PresignedUpload> {
    return Promise.resolve({
      key,
      url: `${FAKE_STORAGE_URL}/upload`,
      fields: { key, 'Content-Type': contentType },
      maxBytes,
      expiresAt: new Date(Date.now() + 5 * 60 * 1000),
    });
  }

  createPresignedDownload(key: string): Promise<string> {
    return Promise.resolve(`${FAKE_STORAGE_URL}/${encodeURIComponent(key)}`);
  }

  putObject(key: string, body: Uint8Array, contentType: string): Promise<void> {
    this.objects.set(key, { body, contentType });
    return Promise.resolve();
  }

  delete(key: string): Promise<void> {
    this.objects.delete(key);
    return Promise.resolve();
  }

  stat(key: string): Promise<StoredObject | null> {
    const object = this.objects.get(key);
    return Promise.resolve(
      object
        ? { size: object.body.byteLength, contentType: object.contentType }
        : null,
    );
  }

  readStart(key: string, length: number): Promise<Uint8Array> {
    return Promise.resolve(
      this.objects.get(key)?.body.slice(0, length) ?? new Uint8Array(),
    );
  }

  clear(): void {
    this.objects.clear();
  }
}
