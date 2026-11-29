/**
 * Infrastruktur demo HRIS Blue Rose Tech di Railway (Infrastructure as Code).
 * Satu file untuk seluruh project: API, worker, cron reset demo, PostgreSQL,
 * Redis, dan Storage Bucket. Frontend di Vercel (dashboard/vercel.json).
 *
 * Menerapkan (Railway CLI >= 5.42.1, sekali di awal dan setiap file ini
 * berubah; Railway tidak membaca folder .railway saat deploy):
 *   railway login
 *   railway link            # pilih project
 *   railway config plan     # tinjau perubahan
 *   railway config apply
 *
 * Deploy kode berjalan otomatis dari GitHub (branch master, root `backend`)
 * dan MENUNGGU CI: `checkSuites: true` = opsi "Wait for CI", deploy baru
 * dibuat setelah workflow GitHub Actions commit itu sukses, dilewati jika
 * gagal. watchPatterns membatasi deploy ke perubahan di backend/.
 *
 * Secret tidak ada di file ini: JWT_ACCESS_SECRET dan JWT_REFRESH_SECRET
 * adalah Shared Variables environment Railway (diisi sekali di dashboard,
 * dirujuk ketiga service). Lihat docs/deploy.md.
 */
import {
  bucket,
  type BuildConfig,
  defineRailway,
  github,
  postgres,
  project,
  redis,
  ref,
  service,
} from 'railway/iac';

/** Repo GitHub dan branch produksi. */
const REPO = 'Fachryza713/Data-Karyawan';
const BRANCH = 'master';

/**
 * Domain publik API. Harus sama dengan tujuan rewrite /api/* di
 * dashboard/vercel.json. Ganti keduanya jika subdomain sudah dipakai orang.
 */
const API_DOMAIN = 'hris-bluerose-api.up.railway.app';

/** Domain frontend Vercel: CORS, cookie, dan link di email. */
const FRONTEND_URL = 'https://hris-bluerose.vercel.app';

/** 03:00 WIB setiap hari (jadwal cron Railway dalam UTC). */
const DEMO_RESET_CRON = '0 20 * * *';

export default defineRailway((ctx) => {
  const db = postgres('postgres');
  const cache = redis('redis');
  // Singapura: paling dekat ke pengguna di Indonesia (upload langsung dari browser).
  const files = bucket('files', { region: 'sin' });

  // Satu image (backend/Dockerfile, stage terakhir = prod) untuk tiga service.
  const source = github(REPO, {
    branch: BRANCH,
    rootDirectory: 'backend',
    checkSuites: true,
  });
  const build: BuildConfig = {
    builder: 'DOCKERFILE',
    dockerfilePath: 'Dockerfile',
    // Relatif ke root repo walau rootDirectory = backend.
    watchPatterns: ['/backend/**'],
  };

  const env = {
    NODE_ENV: 'production',
    LOG_LEVEL: 'info',
    TZ: 'Asia/Jakarta',

    DATABASE_URL: db.env.DATABASE_URL,
    // family=0: ioredis mencoba IPv4 dan IPv6 (private network Railway).
    REDIS_URL: '${{redis.REDIS_URL}}?family=0',

    // ${{shared.JWT_...}}: nilai hanya ada di Railway, tidak di repo.
    JWT_ACCESS_SECRET: ctx.shared.JWT_ACCESS_SECRET,
    JWT_REFRESH_SECRET: ctx.shared.JWT_REFRESH_SECRET,

    // Railway Buckets (S3-compatible, virtual-hosted style).
    S3_ENDPOINT: ref(files, 'ENDPOINT'),
    S3_BUCKET: ref(files, 'BUCKET'),
    S3_REGION: ref(files, 'REGION'),
    S3_ACCESS_KEY: ref(files, 'ACCESS_KEY_ID'),
    S3_SECRET_KEY: ref(files, 'SECRET_ACCESS_KEY'),
    S3_FORCE_PATH_STYLE: 'false',

    // Railway Hobby memblokir SMTP keluar: email dicatat, tidak dikirim.
    MAIL_TRANSPORT: 'log',
    MAIL_FROM: 'HRIS Blue Rose Tech <no-reply@bluerose.test>',

    FRONTEND_URL,
    // Frontend dan API satu origin lewat rewrite Vercel: cookie first-party.
    AUTH_COOKIE_SAMESITE: 'lax',
    // Vercel rewrite + edge Railway: IP klien dua hop dari socket.
    TRUST_PROXY: '2',
    // Bull Board tidak boleh menyala di production (ditolak validasi env).
    ENABLE_QUEUE_DASHBOARD: 'false',

    // Data demo: seed saat rilis jika database kosong, reset tiap malam.
    // Password akun demo sengaja publik (README): default BlueRose#2026.
    // Isi SEED_DEMO_PASSWORD di dashboard untuk menggantinya.
    SEED_DEMO: 'true',
  };

  const api = service('api', {
    source,
    build,
    env: { ...env, PORT: '3000', S3_MANAGE_CORS: 'true' },
    deploy: {
      startCommand: 'node dist/main.js',
      // prisma migrate deploy + CORS bucket + seed demo jika kosong.
      // Gagal = deploy dibatalkan, versi lama tetap berjalan.
      preDeployCommand: ['npm run release'],
      healthcheckPath: '/health',
      healthcheckTimeout: 120,
      restartPolicyType: 'ON_FAILURE',
      restartPolicyMaxRetries: 5,
    },
    networking: { serviceDomains: { [API_DOMAIN]: { port: 3000 } } },
  });

  const worker = service('worker', {
    source,
    build,
    env,
    deploy: {
      startCommand: 'node dist/worker.js',
      restartPolicyType: 'ALWAYS',
    },
  });

  const demoReset = service('demo-reset', {
    source,
    build,
    env,
    deploy: {
      startCommand: 'node dist/demo/demo-cli.js reset',
      cronSchedule: DEMO_RESET_CRON,
      restartPolicyType: 'NEVER',
    },
  });

  return project('hris-blue-rose', {
    resources: [db, cache, files, api, worker, demoReset],
  });
});
