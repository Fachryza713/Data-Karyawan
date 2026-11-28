import { describe, expect, it } from '@jest/globals';
import {
  AuditActions,
  AuthMessages,
} from '../../src/modules/auth/auth.constants.js';
import { api, refreshCookieFrom, setupE2e } from './harness.js';
import { E2E_PASSWORD } from './seed.js';

describe('E2E auth: login, refresh berotasi, deteksi pemakaian ulang', () => {
  const e2e = setupE2e();

  const refreshWith = (token: string) =>
    e2e
      .http()
      .post(api('/auth/refresh'))
      .set('Cookie', `refresh_token=${token}`);

  it('login -> refresh (token berotasi) -> token lama ditolak 401 dan seluruh sesi family dicabut', async () => {
    const session = await e2e.loginAs('employee');
    const me = await session.get(api('/auth/me')).expect(200);
    expect(me.body).toMatchObject({
      id: session.user.id,
      email: 'andi@e2e.test',
      role: 'EMPLOYEE',
    });

    // Refresh memakai cookie yang dipasang saat login (agent).
    const refreshed = await session.post(api('/auth/refresh')).expect(200);
    const rotated = refreshCookieFrom(refreshed);
    expect(rotated).toBeDefined();
    expect(rotated).not.toBe(session.refreshToken);
    const newAccess = (refreshed.body as { accessToken: string }).accessToken;
    await e2e
      .http()
      .get(api('/auth/me'))
      .set('Authorization', `Bearer ${newAccess}`)
      .expect(200);

    // Token lama dipakai lagi = bocor: 401, cookie dihapus, family dicabut.
    const reuse = await refreshWith(session.refreshToken).expect(401);
    expect(reuse.body).toMatchObject({
      statusCode: 401,
      message: AuthMessages.sessionReused,
    });
    expect(String(reuse.headers['set-cookie'])).toMatch(/refresh_token=;/);

    // Token hasil rotasi (milik "pemilik asli") ikut tidak berlaku.
    await refreshWith(rotated!).expect(401);
    await expect(
      e2e.db.refreshToken.count({
        where: { userId: session.user.id, revokedAt: null },
      }),
    ).resolves.toBe(0);
    await expect(
      e2e.db.auditLog.count({
        where: { actorId: session.user.id, action: AuditActions.refreshReuse },
      }),
    ).resolves.toBe(1);
  });

  it('logout mencabut refresh token perangkat itu', async () => {
    const session = await e2e.loginAs('employee');
    await session.post(api('/auth/logout')).expect(204);
    await refreshWith(session.refreshToken).expect(401);
  });

  it('HR soft delete karyawan: karyawan itu tidak bisa login dan refresh token-nya ditolak', async () => {
    const victim = await e2e.loginAs('employee2');
    const hr = await e2e.loginAs('hr');
    const { employeeId, email } = e2e.seed.accounts.employee2;

    await hr.delete(api(`/employees/${employeeId}`)).expect(204);

    const login = await e2e
      .http()
      .post(api('/auth/login'))
      .send({ email, password: E2E_PASSWORD })
      .expect(403);
    expect(login.body.message).toBe(AuthMessages.inactiveAccount);
    expect(refreshCookieFrom(login)).toBeUndefined();

    const refresh = await refreshWith(victim.refreshToken).expect(401);
    expect(refresh.body.message).toBe(AuthMessages.sessionInvalid);
    // Soft delete: data tetap ada untuk HR (bisa dipulihkan), akun nonaktif.
    const detail = await hr.get(api(`/employees/${employeeId}`)).expect(200);
    expect(detail.body).toMatchObject({ isActive: false });
    expect(detail.body.deletedAt).toEqual(expect.any(String));
    await expect(
      e2e.db.refreshToken.count({
        where: { userId: victim.user.id, revokedAt: null },
      }),
    ).resolves.toBe(0);
  });
});
