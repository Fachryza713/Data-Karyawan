import { EnvValidationError, validateEnv } from './env.validation.js';

const validEnv = (): Record<string, unknown> => ({
  DATABASE_URL: 'postgresql://hris:hris@localhost:5432/hris?schema=public',
  REDIS_URL: 'redis://localhost:6379',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  S3_ENDPOINT: 'http://localhost:9000',
  S3_BUCKET: 'hris-files',
  S3_ACCESS_KEY: 'minioadmin',
  S3_SECRET_KEY: 'minioadmin',
  SMTP_HOST: 'localhost',
  SMTP_PORT: '1025',
  MAIL_FROM: 'HRIS Blue Rose Tech <no-reply@bluerose.test>',
  FRONTEND_URL: 'http://localhost:5173',
  TZ: 'Asia/Jakarta',
});

function captureError(config: Record<string, unknown>): EnvValidationError {
  try {
    validateEnv(config);
  } catch (error) {
    if (error instanceof EnvValidationError) {
      return error;
    }
    throw error;
  }
  throw new Error('validateEnv seharusnya gagal');
}

describe('validateEnv', () => {
  it('menerima env lengkap dan mengisi default', () => {
    const env = validateEnv(validEnv());

    expect(env.SMTP_PORT).toBe(1025);
    expect(env.PORT).toBe(3000);
    expect(env.NODE_ENV).toBe('development');
    expect(env.LOG_LEVEL).toBe('info');
    expect(env.TZ).toBe('Asia/Jakarta');
    expect(env.AUTH_COOKIE_SAMESITE).toBe('lax');
    expect(env.S3_REGION).toBe('us-east-1');
    expect(env.S3_PUBLIC_ENDPOINT).toBeUndefined();
  });

  it('menerima S3_PUBLIC_ENDPOINT dan menolak yang bukan URL http(s)', () => {
    expect(
      validateEnv({
        ...validEnv(),
        S3_PUBLIC_ENDPOINT: 'http://localhost:9000',
      }).S3_PUBLIC_ENDPOINT,
    ).toBe('http://localhost:9000');

    const error = captureError({
      ...validEnv(),
      S3_PUBLIC_ENDPOINT: 'localhost:9000',
    });
    expect(error.message).toContain('S3_PUBLIC_ENDPOINT: harus berupa URL');
  });

  it('menolak AUTH_COOKIE_SAMESITE di luar lax/strict/none', () => {
    const error = captureError({
      ...validEnv(),
      AUTH_COOKIE_SAMESITE: 'None!',
    });

    expect(error.message).toContain(
      'AUTH_COOKIE_SAMESITE: harus salah satu dari lax, strict, none',
    );
  });

  it('mendaftar semua variabel yang kurang sekaligus', () => {
    const config = validEnv();
    delete config.DATABASE_URL;
    delete config.REDIS_URL;
    config.SMTP_HOST = '';

    const error = captureError(config);

    expect(error.message).toContain('3 masalah');
    expect(error.message).toContain('DATABASE_URL: wajib diisi');
    expect(error.message).toContain('REDIS_URL: wajib diisi');
    expect(error.message).toContain('SMTP_HOST: wajib diisi');
  });

  it('gagal jika env kosong sama sekali', () => {
    const error = captureError({});

    for (const key of Object.keys(validEnv())) {
      expect(error.message).toContain(`${key}: wajib diisi`);
    }
  });

  it.each([
    ['DATABASE_URL', 'mysql://root@localhost/hris', 'harus berupa URL'],
    ['REDIS_URL', 'http://localhost:6379', 'harus berupa URL'],
    ['S3_ENDPOINT', 'minio:9000', 'harus berupa URL'],
    ['FRONTEND_URL', 'localhost:5173', 'harus berupa URL'],
    ['SMTP_PORT', 'abc', 'harus berupa angka'],
    ['SMTP_PORT', '70000', 'harus di antara 1 dan 65535'],
    ['JWT_ACCESS_SECRET', 'pendek', 'minimal 32 karakter'],
    ['S3_BUCKET', 'Bucket_Besar', 'nama bucket S3 tidak valid'],
    ['TZ', 'Asia/Atlantis', 'zona waktu IANA tidak dikenal'],
  ])('menolak %s = %s', (key, value, expected) => {
    const error = captureError({ ...validEnv(), [key]: value });

    expect(error.message).toContain(`${key}: ${expected}`);
  });

  it('menolak JWT refresh secret yang sama dengan access secret', () => {
    const secret = 'x'.repeat(40);
    const error = captureError({
      ...validEnv(),
      JWT_ACCESS_SECRET: secret,
      JWT_REFRESH_SECRET: secret,
    });

    expect(error.message).toContain(
      'JWT_REFRESH_SECRET: harus berbeda dari JWT_ACCESS_SECRET',
    );
  });

  it('dashboard antrean mati secara default', () => {
    expect(validateEnv(validEnv()).ENABLE_QUEUE_DASHBOARD).toBe(false);
    expect(
      validateEnv({ ...validEnv(), ENABLE_QUEUE_DASHBOARD: 'false' })
        .ENABLE_QUEUE_DASHBOARD,
    ).toBe(false);
  });

  it('ENABLE_QUEUE_DASHBOARD=true mewajibkan user dan password (minimal 12 karakter)', () => {
    const error = captureError({
      ...validEnv(),
      ENABLE_QUEUE_DASHBOARD: 'true',
    });
    expect(error.message).toContain(
      'QUEUE_DASHBOARD_USER: wajib diisi jika ENABLE_QUEUE_DASHBOARD=true',
    );
    expect(error.message).toContain(
      'QUEUE_DASHBOARD_PASSWORD: wajib diisi jika ENABLE_QUEUE_DASHBOARD=true',
    );

    expect(
      captureError({
        ...validEnv(),
        ENABLE_QUEUE_DASHBOARD: 'true',
        QUEUE_DASHBOARD_USER: 'admin',
        QUEUE_DASHBOARD_PASSWORD: 'pendek',
      }).message,
    ).toContain('QUEUE_DASHBOARD_PASSWORD: minimal 12 karakter');

    const env = validateEnv({
      ...validEnv(),
      ENABLE_QUEUE_DASHBOARD: 'true',
      QUEUE_DASHBOARD_USER: 'admin',
      QUEUE_DASHBOARD_PASSWORD: 'rahasia-panjang-sekali',
    });
    expect(env.ENABLE_QUEUE_DASHBOARD).toBe(true);
  });

  it('Bull Board tidak bisa dinyalakan di production', () => {
    expect(
      captureError({
        ...validEnv(),
        NODE_ENV: 'production',
        ENABLE_QUEUE_DASHBOARD: 'true',
        QUEUE_DASHBOARD_USER: 'admin',
        QUEUE_DASHBOARD_PASSWORD: 'rahasia-panjang-sekali',
      }).message,
    ).toContain('ENABLE_QUEUE_DASHBOARD: tidak boleh true di production');
    expect(
      validateEnv({ ...validEnv(), NODE_ENV: 'production' })
        .ENABLE_QUEUE_DASHBOARD,
    ).toBe(false);
  });

  it('default rilis: tanpa trust proxy, SMTP, path-style S3, tanpa CORS bucket, tanpa data demo', () => {
    const env = validateEnv(validEnv());

    expect(env.TRUST_PROXY).toBe(0);
    expect(env.MAIL_TRANSPORT).toBe('smtp');
    expect(env.S3_FORCE_PATH_STYLE).toBe(true);
    expect(env.S3_MANAGE_CORS).toBe(false);
    expect(env.SEED_DEMO).toBe(false);
    expect(env.SEED_DEMO_PASSWORD).toBeUndefined();
  });

  it('nilai production: TRUST_PROXY, S3 virtual-hosted, CORS bucket, data demo', () => {
    const env = validateEnv({
      ...validEnv(),
      TRUST_PROXY: '2',
      S3_FORCE_PATH_STYLE: 'false',
      S3_MANAGE_CORS: 'true',
      SEED_DEMO: 'true',
      SEED_DEMO_PASSWORD: 'Demo#Rahasia1',
    });

    expect(env.TRUST_PROXY).toBe(2);
    expect(env.S3_FORCE_PATH_STYLE).toBe(false);
    expect(env.S3_MANAGE_CORS).toBe(true);
    expect(env.SEED_DEMO).toBe(true);
    expect(env.SEED_DEMO_PASSWORD).toBe('Demo#Rahasia1');
  });

  it.each([
    ['TRUST_PROXY', '-1', 'harus di antara 0 dan 10'],
    ['TRUST_PROXY', '1.5', 'harus bilangan bulat'],
    ['MAIL_TRANSPORT', 'sendgrid', 'harus smtp atau log'],
    ['SEED_DEMO', 'ya', 'harus true atau false'],
    ['SEED_DEMO_PASSWORD', 'pendek', 'minimal 8 karakter'],
  ])('menolak %s = %s', (key, value, expected) => {
    expect(captureError({ ...validEnv(), [key]: value }).message).toContain(
      `${key}: ${expected}`,
    );
  });

  it('MAIL_TRANSPORT=log tidak butuh SMTP_HOST/SMTP_PORT; smtp mewajibkannya', () => {
    const config = validEnv();
    delete config.SMTP_HOST;
    delete config.SMTP_PORT;

    expect(
      validateEnv({ ...config, MAIL_TRANSPORT: 'log' }).MAIL_TRANSPORT,
    ).toBe('log');

    const error = captureError(config);
    expect(error.message).toContain(
      'SMTP_HOST: wajib diisi jika MAIL_TRANSPORT=smtp',
    );
    expect(error.message).toContain(
      'SMTP_PORT: wajib diisi jika MAIL_TRANSPORT=smtp',
    );
  });

  it('ENABLE_QUEUE_DASHBOARD bukan boolean ditolak', () => {
    expect(
      captureError({ ...validEnv(), ENABLE_QUEUE_DASHBOARD: 'mungkin' })
        .message,
    ).toContain('ENABLE_QUEUE_DASHBOARD: harus true atau false');
  });
});
