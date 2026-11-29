import { z } from 'zod';

const REQUIRED = 'wajib diisi';

const isValidTimeZone = (value: string): boolean => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

const urlWithProtocol = (protocol: RegExp, hint: string) =>
  z.url({ protocol, error: `harus berupa URL ${hint}` });

const port = z.coerce
  .number({ error: 'harus berupa angka' })
  .int('harus bilangan bulat')
  .min(1, 'harus di antara 1 dan 65535')
  .max(65535, 'harus di antara 1 dan 65535');

const secret = z.string().min(32, 'minimal 32 karakter');

export const QUEUE_DASHBOARD_PASSWORD_MIN_LENGTH = 12;

export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    PORT: port.default(3000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    // Jumlah reverse proxy tepercaya di depan API (Express "trust proxy").
    // 0 = tidak ada (lokal). Production: Vercel rewrite + edge Railway = 2,
    // supaya req.ip (rate limit login, audit) berisi IP klien, bukan IP proxy.
    TRUST_PROXY: z.coerce
      .number({ error: 'harus berupa angka' })
      .int('harus bilangan bulat')
      .min(0, 'harus di antara 0 dan 10')
      .max(10, 'harus di antara 0 dan 10')
      .default(0),

    DATABASE_URL: urlWithProtocol(
      /^postgres(ql)?$/,
      'postgresql://user:password@host:5432/db',
    ),
    REDIS_URL: urlWithProtocol(/^rediss?$/, 'redis://host:6379'),

    JWT_ACCESS_SECRET: secret,
    JWT_REFRESH_SECRET: secret,

    S3_ENDPOINT: urlWithProtocol(/^https?$/, 'http(s)://host:port'),
    // Alamat storage yang bisa dibuka browser, untuk presigned URL. Isi jika
    // berbeda dari S3_ENDPOINT, misalnya API di Docker memakai http://minio:9000
    // sementara browser membuka http://localhost:9000. Default: S3_ENDPOINT.
    S3_PUBLIC_ENDPOINT: urlWithProtocol(
      /^https?$/,
      'http(s)://host:port',
    ).optional(),
    S3_REGION: z.string().min(1, REQUIRED).default('us-east-1'),
    S3_BUCKET: z
      .string()
      .regex(
        /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/,
        'nama bucket S3 tidak valid (3-63 karakter huruf kecil, angka, titik, strip)',
      ),
    S3_ACCESS_KEY: z.string().min(1, REQUIRED),
    S3_SECRET_KEY: z.string().min(1, REQUIRED),
    // true = path-style (http://host/bucket/key), dibutuhkan MinIO. false =
    // virtual-hosted (https://bucket.host/key), misalnya Railway Buckets.
    S3_FORCE_PATH_STYLE: z
      .stringbool({ error: 'harus true atau false' })
      .default(true),
    // Saat rilis (npm run release): pasang aturan CORS bucket untuk origin
    // FRONTEND_URL, supaya browser bisa upload presigned POST. MinIO lokal
    // tidak memerlukannya (dan tidak mendukung PutBucketCors).
    S3_MANAGE_CORS: z
      .stringbool({ error: 'harus true atau false' })
      .default(false),

    // smtp = kirim lewat SMTP_HOST:SMTP_PORT. log = tidak dikirim, hanya
    // penerima dan subjek yang dicatat di log (demo publik; Railway Hobby
    // memblokir SMTP keluar).
    MAIL_TRANSPORT: z
      .enum(['smtp', 'log'], { error: 'harus smtp atau log' })
      .default('smtp'),
    SMTP_HOST: z.string().min(1, REQUIRED).optional(),
    SMTP_PORT: port.optional(),
    MAIL_FROM: z.string().min(3, REQUIRED),

    FRONTEND_URL: urlWithProtocol(/^https?$/, 'http(s)://host'),
    // SameSite cookie refresh token. Pakai "none" jika frontend dan API beda
    // site (beda domain); cookie lalu otomatis Secure. "lax" cukup untuk
    // localhost:5173 -> localhost:3000 (port tidak membuat beda site).
    AUTH_COOKIE_SAMESITE: z
      .enum(['lax', 'strict', 'none'], {
        error: 'harus salah satu dari lax, strict, none',
      })
      .default('lax'),
    TZ: z.string().refine(isValidTimeZone, 'zona waktu IANA tidak dikenal'),

    // Bull Board di /admin/queues (basic auth). Mati jika tidak diisi "true".
    ENABLE_QUEUE_DASHBOARD: z
      .stringbool({ error: 'harus true atau false' })
      .default(false),
    QUEUE_DASHBOARD_USER: z.string().min(1, REQUIRED).optional(),
    QUEUE_DASHBOARD_PASSWORD: z
      .string()
      .min(
        QUEUE_DASHBOARD_PASSWORD_MIN_LENGTH,
        `minimal ${QUEUE_DASHBOARD_PASSWORD_MIN_LENGTH} karakter`,
      )
      .optional(),

    // Data demo (src/demo): seed saat rilis dan reset harian hanya berjalan
    // jika SEED_DEMO=true. Password akun demo HR dan karyawan.
    SEED_DEMO: z.stringbool({ error: 'harus true atau false' }).default(false),
    SEED_DEMO_PASSWORD: z.string().min(8, 'minimal 8 karakter').optional(),
  })
  // `when`: tetap dicek walau variabel lain bermasalah, supaya semua yang
  // kurang terdaftar sekaligus.
  .refine(
    (env) => env.MAIL_TRANSPORT !== 'smtp' || env.SMTP_HOST !== undefined,
    {
      path: ['SMTP_HOST'],
      message: 'wajib diisi jika MAIL_TRANSPORT=smtp',
      when: () => true,
    },
  )
  .refine(
    (env) => env.MAIL_TRANSPORT !== 'smtp' || env.SMTP_PORT !== undefined,
    {
      path: ['SMTP_PORT'],
      message: 'wajib diisi jika MAIL_TRANSPORT=smtp',
      when: () => true,
    },
  )
  .refine(
    (env) => !(env.NODE_ENV === 'production' && env.ENABLE_QUEUE_DASHBOARD),
    {
      path: ['ENABLE_QUEUE_DASHBOARD'],
      message: 'tidak boleh true di production',
    },
  )
  .refine((env) => env.JWT_ACCESS_SECRET !== env.JWT_REFRESH_SECRET, {
    path: ['JWT_REFRESH_SECRET'],
    message: 'harus berbeda dari JWT_ACCESS_SECRET',
  })
  .refine((env) => !env.ENABLE_QUEUE_DASHBOARD || env.QUEUE_DASHBOARD_USER, {
    path: ['QUEUE_DASHBOARD_USER'],
    message: 'wajib diisi jika ENABLE_QUEUE_DASHBOARD=true',
  })
  .refine(
    (env) => !env.ENABLE_QUEUE_DASHBOARD || env.QUEUE_DASHBOARD_PASSWORD,
    {
      path: ['QUEUE_DASHBOARD_PASSWORD'],
      message: 'wajib diisi jika ENABLE_QUEUE_DASHBOARD=true',
    },
  );

export type Env = z.infer<typeof envSchema>;

export class EnvValidationError extends Error {
  constructor(problems: string[]) {
    super(
      [
        `Konfigurasi environment tidak valid (${problems.length} masalah):`,
        ...problems.map((problem) => `  - ${problem}`),
        'Lengkapi variabel di atas (lihat backend/.env.example) lalu jalankan ulang.',
      ].join('\n'),
    );
    this.name = 'EnvValidationError';
    // Stack trace tidak membantu di sini; log startup cukup berisi daftar env.
    this.stack = `${this.name}: ${this.message}`;
  }
}

/**
 * Dipakai ConfigModule saat startup. Melempar EnvValidationError yang
 * mendaftar semua variabel bermasalah sekaligus, bukan satu per satu.
 */
export function validateEnv(config: Record<string, unknown>): Env {
  const result = envSchema.safeParse(config);
  if (result.success) {
    return result.data;
  }

  const problems = result.error.issues.map((issue) => {
    const key = issue.path.join('.');
    const raw = config[key];
    // Aturan antar-variabel (refine) membawa pesannya sendiri.
    const missing =
      (raw === undefined || raw === '') && issue.code !== 'custom';
    return `${key}: ${missing ? REQUIRED : issue.message}`;
  });
  throw new EnvValidationError([...new Set(problems)]);
}
