import { describe, expect, it } from '@jest/globals';
import { api, setupE2e } from './harness.js';
import { INSIDE_OFFICE, OFFICE, OUTSIDE_OFFICE } from './seed.js';

describe('E2E absensi: radius kantor dan izin WFH', () => {
  const e2e = setupE2e();

  it('absen masuk di dalam radius sukses, absen kedua 409, di luar radius 422 + distanceM', async () => {
    const andi = await e2e.loginAs('employee');
    const bunga = await e2e.loginAs('employee2');

    // Senin 08:00 WIB (TestClock), shift 08:30: tepat waktu, mode kantor.
    const clockIn = await andi
      .post(api('/attendances/me/clock-in'))
      .send(INSIDE_OFFICE)
      .expect(201);
    expect(clockIn.body).toMatchObject({
      date: '2026-12-07',
      status: 'ON_TIME',
      mode: 'OFFICE',
      lateMinutes: 0,
    });
    expect(clockIn.body.clockIn.distanceM).toBeLessThanOrEqual(OFFICE.radiusM);

    const again = await andi
      .post(api('/attendances/me/clock-in'))
      .send(INSIDE_OFFICE)
      .expect(409);
    expect(again.body.statusCode).toBe(409);

    const outside = await bunga
      .post(api('/attendances/me/clock-in'))
      .send(OUTSIDE_OFFICE)
      .expect(422);
    expect(outside.body.details).toEqual({
      distanceM: expect.any(Number),
      radiusM: OFFICE.radiusM,
    });
    expect(outside.body.details.distanceM).toBeGreaterThan(OFFICE.radiusM);
    // Penolakan tidak membuat baris absen.
    await expect(
      e2e.db.attendance.count({
        where: { employeeId: e2e.seed.accounts.employee2.employeeId },
      }),
    ).resolves.toBe(0);
  });

  it('WFH: ditolak sebelum HR approve, diterima dengan mode WFH setelah approve', async () => {
    const andi = await e2e.loginAs('employee');
    const hr = await e2e.loginAs('hr');

    // WFH diajukan paling lambat H-1 (hari ini Senin, WFH untuk Selasa).
    const submitted = await andi
      .post(api('/leave-requests/me'))
      .send({
        kind: 'WFH',
        startDate: '2026-12-08',
        endDate: '2026-12-08',
        reason: 'Menunggu teknisi internet di rumah',
      })
      .expect(201);
    expect(submitted.body).toMatchObject({ kind: 'WFH', status: 'PENDING' });

    e2e.clock.set('2026-12-08T08:10');
    const pending = await andi
      .post(api('/attendances/me/clock-in'))
      .send(OUTSIDE_OFFICE)
      .expect(422);
    expect(pending.body.details.distanceM).toBeGreaterThan(OFFICE.radiusM);

    await hr
      .post(api(`/leave-requests/${submitted.body.id}/approve`))
      .send({})
      .expect(200);

    const today = await andi.get(api('/attendances/me/today')).expect(200);
    expect(today.body.approvedRemoteMode).toBe('WFH');

    const accepted = await andi
      .post(api('/attendances/me/clock-in'))
      .send(OUTSIDE_OFFICE)
      .expect(201);
    expect(accepted.body).toMatchObject({
      date: '2026-12-08',
      mode: 'WFH',
      status: 'ON_TIME',
    });
  });
});
