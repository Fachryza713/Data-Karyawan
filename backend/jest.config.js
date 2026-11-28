import { fileURLToPath } from 'node:url';

/** Path absolut file di src/ (kunci coverageThreshold di-resolve dari cwd). */
const srcFile = (file) =>
  fileURLToPath(new URL(`./src/${file}`, import.meta.url));

/**
 * Unit test (src/**\/*.spec.ts). Proyek ini ESM (paket Nest 12 hanya ESM),
 * jadi Jest dijalankan dengan --experimental-vm-modules (lihat script "test").
 *
 * @type {import('jest').Config}
 */
export default {
  rootDir: 'src',
  testEnvironment: 'node',
  testRegex: '.*\\.spec\\.ts$',
  moduleFileExtensions: ['ts', 'js', 'json'],
  extensionsToTreatAsEsm: ['.ts'],
  // Import relatif ditulis dengan akhiran .js (aturan ESM); arahkan ke file .ts.
  moduleNameMapper: {
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
  transform: {
    '^.+\\.ts$': ['ts-jest', { useESM: true }],
  },
  setupFiles: ['<rootDir>/../test/preload-cjs.ts'],
  collectCoverageFrom: [
    '**/*.ts',
    '!**/*.spec.ts',
    '!generated/**',
    '!main.ts',
  ],
  coverageDirectory: '../coverage',
  // text-summary di log CI, lcov (HTML) + json-summary untuk artifact.
  coverageReporters: ['text-summary', 'lcov', 'json-summary'],
  // Logika inti wajib tetap teruji minimal 80% (npm run test:cov gagal jika
  // turun).
  coverageThreshold: Object.fromEntries(
    [
      'modules/payroll/payroll-calculator.ts',
      'modules/attendance/geo.service.ts',
      // Logika status cuti: transisi, jendela pengajuan, review HR.
      'modules/leave/leave-rules.ts',
      'modules/leave/leave-review.service.ts',
      // Auth service: login, refresh berotasi, kebijakan akun.
      'modules/auth/auth.service.ts',
      'modules/auth/refresh-token.service.ts',
      'modules/auth/account-policy.ts',
    ].map((file) => [
      srcFile(file),
      { statements: 80, branches: 80, functions: 80, lines: 80 },
    ]),
  ),
};
