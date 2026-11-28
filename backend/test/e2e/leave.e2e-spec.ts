import { describe, expect, it } from '@jest/globals';
import { api, setupE2e } from './harness.js';
import { ANNUAL_QUOTA, INSIDE_OFFICE, SEED_YEAR } from './seed.js';

describe('E2E cuti tahunan: approve HR, saldo, dan absensi LEAVE', () => {
  const e2e = setupE2e();

  it('ajukan cuti, HR approve: saldo berkurang, absensi hari itu LEAVE, approve ulang 409', async () => {
    const andi = await e2e.loginAs('employee');
    const hr = await e2e.loginAs('hr');

    const types = await andi.get(api('/leave-types')).expect(200);
    const annual = (types.body as Array<{ id: string; code: string }>).find(
      (type) => type.code === 'ANNUAL',
    );
    expect(annual).toBeDefined();

    // Senin-Selasa = 2 hari kerja, mulai hari ini.
    const submitted = await andi
      .post(api('/leave-requests/me'))
      .send({
        kind: 'LEAVE',
        leaveTypeId: annual!.id,
        startDate: '2026-12-07',
        endDate: '2026-12-08',
        reason: 'Acara keluarga',
      })
      .expect(201);
    expect(submitted.body).toMatchObject({
      status: 'PENDING',
      workingDays: 2,
    });

    // Pengajuan pending belum memotong saldo.
    const before = await andi.get(api('/leave-balances/me')).expect(200);
    expect(before.body).toMatchObject({
      year: SEED_YEAR,
      quota: ANNUAL_QUOTA,
      used: 0,
      remaining: ANNUAL_QUOTA,
      pendingDays: 2,
    });

    const approve = () =>
      hr.post(api(`/leave-requests/${submitted.body.id}/approve`)).send({});
    const approved = await approve().expect(200);
    expect(approved.body.status).toBe('APPROVED');

    const after = await andi.get(api('/leave-balances/me')).expect(200);
    expect(after.body).toMatchObject({
      used: 2,
      remaining: ANNUAL_QUOTA - 2,
      pendingDays: 0,
    });

    const today = await andi.get(api('/attendances/me/today')).expect(200);
    expect(today.body.attendance).toMatchObject({
      date: '2026-12-07',
      status: 'LEAVE',
    });
    const rows = await e2e.db.attendance.findMany({
      where: { employeeId: e2e.seed.accounts.employee.employeeId },
      select: { status: true },
    });
    expect(rows.map((row) => row.status)).toEqual(['LEAVE', 'LEAVE']);
    // Hari cuti tidak bisa absen masuk.
    await andi
      .post(api('/attendances/me/clock-in'))
      .send(INSIDE_OFFICE)
      .expect(409);

    // Approve kedua kali: status sudah final, saldo tidak terpotong lagi.
    const again = await approve().expect(409);
    expect(again.body.statusCode).toBe(409);
    const final = await andi.get(api('/leave-balances/me')).expect(200);
    expect(final.body.used).toBe(2);
  });
});
