import { parseDateOnly } from '../../src/common/validation/date-only.js';
import { Prisma } from '../../src/generated/prisma/client.js';
import { hashPassword } from '../../src/modules/auth/auth.crypto.js';
import type { AppPrismaClient } from '../../src/prisma/prisma.service.js';

/** Password semua akun seed E2E (hanya untuk database test). */
export const E2E_PASSWORD = 'E2e#Rahasia2026';

/** Kantor seed: titik pusat radius absen 100 m. */
export const OFFICE = { lat: -6.224889, lng: 106.809889, radiusM: 100 };

/** Kira-kira 50 m dari kantor (di dalam radius). */
export const INSIDE_OFFICE = { lat: -6.2244, lng: 106.80995, accuracy: 10 };

/** Kira-kira 5 km dari kantor (di luar radius). */
export const OUTSIDE_OFFICE = { lat: -6.18, lng: 106.81, accuracy: 10 };

/** Tahun saldo cuti seed = tahun jam test (lihat harness). */
export const SEED_YEAR = 2026;
export const ANNUAL_QUOTA = 12;

export type AccountKey = 'hr' | 'employee' | 'employee2';

export type SeedAccount = {
  key: AccountKey;
  userId: string;
  employeeId: string;
  email: string;
  fullName: string;
  nip: string;
};

export type SeedData = {
  accounts: Record<AccountKey, SeedAccount>;
  departmentId: string;
  positionId: string;
  officeLocationId: string;
  shiftId: string;
};

const ACCOUNTS: ReadonlyArray<{
  key: AccountKey;
  role: 'HR' | 'EMPLOYEE';
  email: string;
  fullName: string;
  nip: string;
}> = [
  {
    key: 'hr',
    role: 'HR',
    email: 'hr@e2e.test',
    fullName: 'Hana Rahmawati',
    nip: 'BRT-2024-0001',
  },
  {
    key: 'employee',
    role: 'EMPLOYEE',
    email: 'andi@e2e.test',
    fullName: 'Andi Pratama',
    nip: 'BRT-2024-0002',
  },
  {
    key: 'employee2',
    role: 'EMPLOYEE',
    email: 'bunga@e2e.test',
    fullName: 'Bunga Lestari',
    nip: 'BRT-2024-0003',
  },
];

let passwordHash: Promise<string> | undefined;

/**
 * Seed minimal yang dibuat ulang sebelum setiap test: satu departemen,
 * jabatan, kantor, shift, satu HR, dua karyawan, dan saldo cuti tahun ini.
 * Jenis cuti dan tarif BPJS sudah diisi migrasi.
 */
export async function seedBaseline(client: AppPrismaClient): Promise<SeedData> {
  // argon2 sengaja lambat: hash dihitung sekali per proses test.
  passwordHash ??= hashPassword(E2E_PASSWORD);
  const hash = await passwordHash;

  const department = await client.department.create({
    data: { name: 'Engineering' },
  });
  const position = await client.position.create({
    data: { name: 'Software Engineer', departmentId: department.id },
  });
  const office = await client.officeLocation.create({
    data: {
      name: 'Kantor Pusat E2E',
      latitude: new Prisma.Decimal(OFFICE.lat),
      longitude: new Prisma.Decimal(OFFICE.lng),
      radiusM: OFFICE.radiusM,
    },
  });
  const shift = await client.shift.create({
    data: { name: 'Reguler', startTime: '08:30', endTime: '17:30' },
  });

  const accounts = {} as Record<AccountKey, SeedAccount>;
  for (const account of ACCOUNTS) {
    const user = await client.user.create({
      data: { email: account.email, passwordHash: hash, role: account.role },
    });
    const employee = await client.employee.create({
      data: {
        userId: user.id,
        nip: account.nip,
        fullName: account.fullName,
        joinDate: parseDateOnly('2024-01-02'),
        employmentStatus: 'PERMANENT',
        departmentId: department.id,
        positionId: position.id,
        officeLocationId: office.id,
        shiftId: shift.id,
      },
    });
    await client.leaveBalance.create({
      data: { employeeId: employee.id, year: SEED_YEAR, quota: ANNUAL_QUOTA },
    });
    accounts[account.key] = {
      key: account.key,
      userId: user.id,
      employeeId: employee.id,
      email: account.email,
      fullName: account.fullName,
      nip: account.nip,
    };
  }

  return {
    accounts,
    departmentId: department.id,
    positionId: position.id,
    officeLocationId: office.id,
    shiftId: shift.id,
  };
}
