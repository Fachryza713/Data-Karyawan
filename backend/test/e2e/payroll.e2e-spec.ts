import { describe, expect, it } from '@jest/globals';
import { type AuthedAgent, api, setupE2e } from './harness.js';

type PeriodDetail = {
  id: string;
  status: string;
  itemCount: number;
  items: Array<{ id: string; employeeId: string; bonus: string; net: string }>;
};

describe('E2E payroll: run idempoten, bonus, finalize, slip karyawan', () => {
  const e2e = setupE2e();

  const salary = (hr: AuthedAgent, employeeId: string, baseSalary: string) =>
    hr
      .post(api(`/employees/${employeeId}/salary-structures`))
      .send({
        baseSalary,
        fixedAllowance: '1000000',
        bankName: 'BCA',
        bankAccountLast4: '4321',
        effectiveFrom: '2026-12-01',
      })
      .expect(201);

  it('buat periode, run dua kali (jumlah item sama), isi bonus, finalize, slip terlihat karyawan, item terkunci', async () => {
    const hr = await e2e.loginAs('hr');
    const { employee, employee2, hr: hrAccount } = e2e.seed.accounts;
    await salary(hr, employee.employeeId, '8000000');
    await salary(hr, employee2.employeeId, '6500000');

    const created = await hr
      .post(api('/payroll-periods'))
      .send({ period: '2026-12' })
      .expect(201);
    expect(created.body).toMatchObject({ period: '2026-12', status: 'DRAFT' });
    const periodId = created.body.id as string;

    const run = () => hr.post(api(`/payroll-periods/${periodId}/run`));
    const first = await run().expect(200);
    expect(first.body).toMatchObject({ created: 2, updated: 0, removed: 0 });
    // HR seed belum punya struktur gaji: dilewati, bukan error.
    expect(first.body.skipped).toEqual([
      expect.objectContaining({ employeeId: hrAccount.employeeId }),
    ]);
    const second = await run().expect(200);
    expect(second.body).toMatchObject({ created: 0, updated: 2, removed: 0 });
    await expect(
      e2e.db.payrollItem.count({ where: { periodId } }),
    ).resolves.toBe(2);

    const detail = await hr
      .get(api(`/payroll-periods/${periodId}`))
      .expect(200);
    const body = detail.body as PeriodDetail;
    expect(body.itemCount).toBe(2);
    const andiItem = body.items.find(
      (item) => item.employeeId === employee.employeeId,
    )!;
    // Uang selalu string desimal di API, tidak pernah angka JSON.
    expect(typeof andiItem.net).toBe('string');

    const patched = await hr
      .patch(api(`/payroll-items/${andiItem.id}`))
      .send({ bonus: '500000' })
      .expect(200);
    expect(patched.body.bonus).toBe('500000.00');
    // Run ulang mempertahankan bonus yang diisi HR.
    await run().expect(200);
    const kept = await e2e.db.payrollItem.findUniqueOrThrow({
      where: { id: andiItem.id },
      select: { bonus: true },
    });
    expect(kept.bonus.toFixed(2)).toBe('500000.00');

    const finalized = await hr
      .post(api(`/payroll-periods/${periodId}/finalize`))
      .send({})
      .expect(200);
    expect(finalized.body.status).toBe('FINAL');

    const andi = await e2e.loginAs('employee');
    const list = await andi.get(api('/payslips/me')).expect(200);
    expect(JSON.stringify(list.body)).toContain(periodId);
    const slip = await andi.get(api(`/payslips/me/${periodId}`)).expect(200);
    expect(slip.body).toMatchObject({
      periodId,
      period: '2026-12',
      employee: { fullName: employee.fullName, nip: employee.nip },
      earnings: {
        baseSalary: '8000000.00',
        fixedAllowance: '1000000.00',
        bonus: '500000.00',
        gross: '9500000.00',
      },
    });

    const locked = await hr
      .patch(api(`/payroll-items/${andiItem.id}`))
      .send({ bonus: '999999' })
      .expect(409);
    expect(locked.body.message).toMatch(/tidak bisa diubah/);
    await run().expect(409);
    const unchanged = await e2e.db.payrollItem.findUniqueOrThrow({
      where: { id: andiItem.id },
      select: { bonus: true },
    });
    expect(unchanged.bonus.toFixed(2)).toBe('500000.00');
  });
});
