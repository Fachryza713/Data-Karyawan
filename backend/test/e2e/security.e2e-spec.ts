import { describe, expect, it } from '@jest/globals';
import type request from 'supertest';
import { type AuthedAgent, api, setupE2e, type TestAgent } from './harness.js';
import {
  concretePath,
  listRoutes,
  openApiPath,
  type RouteInfo,
} from './routes.js';
import { E2E_PASSWORD, INSIDE_OFFICE } from './seed.js';

/**
 * Route yang sengaja boleh dipakai SEMUA user yang login (tanpa @Roles).
 * Endpoint baru tanpa @Public/@Roles membuat test gagal sampai diberi
 * @Roles(...) atau, jika memang untuk semua role, didaftarkan di sini.
 */
const ANY_ROLE_ROUTES = [
  'DELETE /api/v1/employees/me/photo',
  'GET /api/v1/auth/me',
  'GET /api/v1/employees/me',
  'GET /api/v1/holidays',
  'GET /api/v1/settings/admin-contact',
  'GET /api/v1/settings/hr-contact',
  'PATCH /api/v1/employees/me',
  'PATCH /api/v1/employees/me/photo',
  'POST /api/v1/auth/logout-all',
  'POST /api/v1/employees/me/photo/upload-url',
];

/** Agent login atau request tanpa sesi (keduanya TestAgent supertest). */
type Client = TestAgent;

function call(client: Client, route: RouteInfo): request.Test {
  const url = concretePath(route.path);
  switch (route.method) {
    case 'GET':
      return client.get(url);
    case 'POST':
      return client.post(url).send({});
    case 'PUT':
      return client.put(url).send({});
    case 'PATCH':
      return client.patch(url).send({});
    case 'DELETE':
      return client.delete(url);
    default:
      throw new Error(`Method ${route.method} belum didukung test`);
  }
}

/** Status tiap route yang tidak sesuai harapan, contoh ["GET /x -> 200"]. */
async function unexpectedStatuses(
  client: Client,
  routes: RouteInfo[],
  expected: number,
): Promise<string[]> {
  const wrong: string[] = [];
  for (const route of routes) {
    const res = await call(client, route);
    if (res.status !== expected) {
      wrong.push(`${route.key} -> ${res.status}`);
    }
  }
  return wrong;
}

const isHrOnly = (route: RouteInfo) =>
  route.roles !== undefined &&
  route.roles.includes('HR') &&
  !route.roles.includes('EMPLOYEE');

describe('E2E keamanan', () => {
  const e2e = setupE2e();

  describe('otorisasi berdasarkan metadata route', () => {
    it('setiap route wajib @Public, @Roles, atau terdaftar di ANY_ROLE_ROUTES', () => {
      const routes = listRoutes(e2e.app);
      expect(routes.length).toBeGreaterThan(50);
      const unguarded = routes
        .filter((route) => !route.isPublic && route.roles === undefined)
        .map((route) => route.key);
      expect(unguarded).toEqual(ANY_ROLE_ROUTES);
    });

    it('karyawan mendapat 403 di SEMUA endpoint @Roles(HR)', async () => {
      const hrOnly = listRoutes(e2e.app).filter(isHrOnly);
      expect(hrOnly.length).toBeGreaterThan(40);
      const employee = await e2e.loginAs('employee');
      await expect(unexpectedStatuses(employee, hrOnly, 403)).resolves.toEqual(
        [],
      );
    });

    it('HR mendapat 403 di endpoint khusus karyawan (absen GPS)', async () => {
      const employeeOnly = listRoutes(e2e.app).filter(
        (route) => route.roles !== undefined && !route.roles.includes('HR'),
      );
      expect(employeeOnly.map((route) => route.key)).toContain(
        'POST /api/v1/attendances/me/clock-in',
      );
      const hr = await e2e.loginAs('hr');
      await expect(unexpectedStatuses(hr, employeeOnly, 403)).resolves.toEqual(
        [],
      );
    });

    it('tanpa access token: 401 di semua route non-@Public', async () => {
      const protectedRoutes = listRoutes(e2e.app).filter(
        (route) => !route.isPublic,
      );
      await expect(
        unexpectedStatuses(e2e.http(), protectedRoutes, 401),
      ).resolves.toEqual([]);
    });

    it('semua route terdokumentasi di Swagger (ada summary)', async () => {
      const doc = await e2e.http().get('/docs-json').expect(200);
      const paths = doc.body.paths as Record<
        string,
        Record<string, { summary?: string }>
      >;
      const missing = listRoutes(e2e.app)
        .filter(
          (route) =>
            !paths[openApiPath(route.path)]?.[route.method.toLowerCase()]
              ?.summary,
        )
        .map((route) => route.key);
      expect(missing).toEqual([]);
    });
  });

  describe('IDOR: karyawan A tidak bisa menyentuh data karyawan B', () => {
    /** B punya absen, pengajuan cuti, slip FINAL, dan notifikasi. */
    async function seedEmployeeB(hr: AuthedAgent) {
      const bunga = await e2e.loginAs('employee2');
      const { employee2 } = e2e.seed.accounts;
      await bunga
        .post(api('/attendances/me/clock-in'))
        .send(INSIDE_OFFICE)
        .expect(201);
      const leave = await bunga
        .post(api('/leave-requests/me'))
        .send({
          kind: 'WFH',
          startDate: '2026-12-09',
          endDate: '2026-12-09',
          reason: 'Renovasi rumah',
        })
        .expect(201);
      const rejected = await bunga
        .post(api('/leave-requests/me'))
        .send({
          kind: 'WFH',
          startDate: '2026-12-10',
          endDate: '2026-12-10',
          reason: 'Tukang datang',
        })
        .expect(201);
      await hr
        .post(api(`/leave-requests/${rejected.body.id}/reject`))
        .send({ note: 'Ada rapat tatap muka' })
        .expect(200);
      await hr
        .post(api(`/employees/${employee2.employeeId}/salary-structures`))
        .send({
          baseSalary: '6500000',
          bankName: 'BNI',
          bankAccountLast4: '7788',
          effectiveFrom: '2026-12-01',
        })
        .expect(201);
      const period = await hr
        .post(api('/payroll-periods'))
        .send({ period: '2026-12' })
        .expect(201);
      await hr.post(api(`/payroll-periods/${period.body.id}/run`)).expect(200);
      await hr
        .post(api(`/payroll-periods/${period.body.id}/finalize`))
        .send({})
        .expect(200);
      return {
        leaveRequestId: leave.body.id as string,
        periodId: period.body.id as string,
      };
    }

    it('endpoint HR dengan ID karyawan B: 403; endpoint /me dengan ID milik B: 404', async () => {
      const hr = await e2e.loginAs('hr');
      const { leaveRequestId, periodId } = await seedEmployeeB(hr);
      const andi = await e2e.loginAs('employee');
      const { employeeId } = e2e.seed.accounts.employee2;

      const forbidden: Array<[string, () => request.Test]> = [
        ['GET employee', () => andi.get(api(`/employees/${employeeId}`))],
        [
          'PATCH employee',
          () =>
            andi.patch(api(`/employees/${employeeId}`)).send({ phone: '0811' }),
        ],
        ['DELETE employee', () => andi.delete(api(`/employees/${employeeId}`))],
        [
          'GET salary',
          () => andi.get(api(`/employees/${employeeId}/salary-structures`)),
        ],
        [
          'GET leave request',
          () => andi.get(api(`/leave-requests/${leaveRequestId}`)),
        ],
        [
          'APPROVE leave request',
          () =>
            andi
              .post(api(`/leave-requests/${leaveRequestId}/approve`))
              .send({}),
        ],
        [
          'GET payroll period',
          () => andi.get(api(`/payroll-periods/${periodId}`)),
        ],
        [
          'GET employer contributions',
          () =>
            andi.get(
              api(`/payroll-periods/${periodId}/employer-contributions`),
            ),
        ],
      ];
      for (const [label, send] of forbidden) {
        const res = await send();
        expect([label, res.status]).toEqual([label, 403]);
      }

      // Endpoint /me memakai ID dari JWT: ID milik B tidak ditemukan.
      await andi
        .post(api(`/leave-requests/me/${leaveRequestId}/cancel`))
        .send({})
        .expect(404);
      await andi.get(api(`/payslips/me/${periodId}`)).expect(404);
      await andi.get(api(`/payslips/me/${periodId}/pdf`)).expect(404);

      // Data B tidak berubah.
      const request = await e2e.db.leaveRequest.findUniqueOrThrow({
        where: { id: leaveRequestId },
        select: { status: true },
      });
      expect(request.status).toBe('PENDING');
      const employee = await e2e.db.employee.findUniqueOrThrow({
        where: { id: employeeId },
        select: { phone: true, deletedAt: true },
      });
      expect(employee).toEqual({ phone: null, deletedAt: null });
    });

    it('semua GET /me milik A tidak pernah memuat data B', async () => {
      const hr = await e2e.loginAs('hr');
      await seedEmployeeB(hr);
      const andi = await e2e.loginAs('employee');
      const { employee, employee2 } = e2e.seed.accounts;
      // Penanda data B: identitas dan ID setiap baris milik B. Response
      // "milik saya" tidak memuat nama/ID karyawan, jadi ID barisnya juga dicek.
      const ownedByB = { employeeId: employee2.employeeId };
      const [requests, attendances, items, balances, notifications] =
        await Promise.all([
          e2e.db.leaveRequest.findMany({ where: ownedByB }),
          e2e.db.attendance.findMany({ where: ownedByB }),
          e2e.db.payrollItem.findMany({ where: ownedByB }),
          e2e.db.leaveBalance.findMany({ where: ownedByB }),
          e2e.db.notification.findMany({ where: { userId: employee2.userId } }),
        ]);
      expect(requests).toHaveLength(2);
      expect(attendances).toHaveLength(1);
      expect(items).toHaveLength(1);
      expect(notifications.length).toBeGreaterThan(0);
      const markers = [
        employee2.userId,
        employee2.employeeId,
        employee2.fullName,
        employee2.nip,
        employee2.email,
        ...requests.flatMap((row) => [row.id, row.reason]),
        ...[...attendances, ...items, ...balances, ...notifications].map(
          (row) => row.id,
        ),
      ];

      const meRoutes = listRoutes(e2e.app).filter(
        (route) =>
          route.method === 'GET' &&
          !route.isPublic &&
          route.path.includes('/me') &&
          !route.path.includes(':') &&
          (route.roles === undefined || route.roles.includes('EMPLOYEE')),
      );
      expect(meRoutes.length).toBeGreaterThanOrEqual(10);

      for (const route of meRoutes) {
        const res = await andi.get(route.path);
        expect([route.key, res.status]).toEqual([route.key, 200]);
        const body = JSON.stringify(res.body);
        for (const marker of markers) {
          expect([route.key, body.includes(marker)]).toEqual([
            route.key,
            false,
          ]);
        }
      }
      const profile = await andi.get(api('/employees/me')).expect(200);
      expect(profile.body).toMatchObject({
        id: employee.employeeId,
        fullName: employee.fullName,
      });
    });
  });

  describe('validasi input', () => {
    it('field asing di body dan query ditolak 400 (forbidNonWhitelisted)', async () => {
      const andi = await e2e.loginAs('employee');
      const { employee, employee2 } = e2e.seed.accounts;

      const selfPromotion = await andi
        .patch(api('/employees/me'))
        .send({ phone: '081234567890', role: 'HR' })
        .expect(400);
      expect(JSON.stringify(selfPromotion.body.message)).toContain(
        'property role should not exist',
      );

      // Mengajukan atas nama orang lain lewat body juga ditolak.
      await andi
        .post(api('/leave-requests/me'))
        .send({
          kind: 'WFH',
          employeeId: employee2.employeeId,
          startDate: '2026-12-09',
          endDate: '2026-12-09',
          reason: 'Coba-coba',
        })
        .expect(400);
      await andi
        .get(api(`/leave-requests/me?employeeId=${employee2.employeeId}`))
        .expect(400);
      await e2e
        .http()
        .post(api('/auth/login'))
        .send({
          email: employee.email,
          password: E2E_PASSWORD,
          role: 'HR',
        })
        .expect(400);

      // Tidak ada yang tersimpan dari request yang ditolak.
      const row = await e2e.db.employee.findUniqueOrThrow({
        where: { id: employee.employeeId },
        select: { phone: true },
      });
      expect(row.phone).toBeNull();
      await expect(e2e.db.leaveRequest.count()).resolves.toBe(0);
    });
  });

  describe('rate limit login', () => {
    it('percobaan ke-6 dalam 1 menit ditolak 429 (walau password benar)', async () => {
      const { email } = e2e.seed.accounts.employee;
      const login = (password: string) =>
        e2e.http().post(api('/auth/login')).send({ email, password });

      for (let attempt = 1; attempt <= 5; attempt += 1) {
        await login('password-salah').expect(401);
      }
      const blocked = await login(E2E_PASSWORD).expect(429);
      expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
      expect(blocked.body).toMatchObject({ statusCode: 429 });

      // Batas per IP + email: akun lain dari IP yang sama tetap bisa login.
      await e2e.loginAs('employee2');
    });
  });

  describe('response tidak pernah memuat hash', () => {
    it('login, profil, dan data karyawan HR tanpa passwordHash/tokenHash', async () => {
      const hr = await e2e.loginAs('hr');
      const andi = await e2e.loginAs('employee');
      const { employeeId } = e2e.seed.accounts.employee;
      const responses = await Promise.all([
        hr.get(api('/auth/me')),
        hr.get(api('/employees')),
        hr.get(api(`/employees/${employeeId}`)),
        hr.get(api('/leave-requests')),
        andi.get(api('/auth/me')),
        andi.get(api('/employees/me')),
        andi.post(api('/auth/refresh')),
      ]);
      for (const res of responses) {
        expect(res.status).toBeLessThan(400);
        expect(JSON.stringify(res.body)).not.toMatch(
          /passwordHash|password_hash|tokenHash|token_hash|argon2/,
        );
      }
      // Semua response lain di suite diperiksa otomatis (harness afterEach).
      expect(e2e.leaks).toEqual([]);
    });
  });
});
