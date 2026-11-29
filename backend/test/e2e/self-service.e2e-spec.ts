import { describe, expect, it } from '@jest/globals';
import { type AuthedAgent, api, setupE2e } from './harness.js';

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00,
]);
const PDF = new TextEncoder().encode('%PDF-1.4\n% surat dokter\n');

describe('E2E layanan mandiri karyawan: lampiran dan foto profil', () => {
  const e2e = setupE2e();

  /** Upload lewat presigned URL (storage in-memory menerima isi file). */
  async function upload(
    agent: AuthedAgent,
    path: string,
    contentType: string,
    body: Uint8Array,
  ): Promise<string> {
    const res = await agent
      .post(api(path))
      .send({ contentType, size: body.byteLength })
      .expect(200);
    const key = res.body.key as string;
    await e2e.storage.putObject(key, body, contentType);
    return key;
  }

  it('lampiran pengajuan: pemilik dapat link 5 menit; karyawan lain dan pengajuan tanpa lampiran 404', async () => {
    const andi = await e2e.loginAs('employee');
    const bunga = await e2e.loginAs('employee2');
    const types = await andi.get(api('/leave-types')).expect(200);
    const sick = (types.body as Array<{ id: string; code: string }>).find(
      (type) => type.code === 'SICK',
    )!;

    const attachmentKey = await upload(
      andi,
      '/leave-requests/me/attachments/upload-url',
      'application/pdf',
      PDF,
    );
    const withFile = await andi
      .post(api('/leave-requests/me'))
      .send({
        kind: 'LEAVE',
        leaveTypeId: sick.id,
        startDate: '2026-12-07',
        endDate: '2026-12-08',
        reason: 'Demam',
        attachmentKey,
      })
      .expect(201);
    expect(withFile.body.hasAttachment).toBe(true);

    const link = await andi
      .get(api(`/leave-requests/me/${withFile.body.id}/attachment`))
      .expect(200);
    expect(link.body.url).toContain(encodeURIComponent(attachmentKey));
    expect(Date.parse(String(link.body.expiresAt))).toBeGreaterThan(Date.now());

    // ID pengajuan Andi di endpoint /me milik Bunga: tidak ditemukan.
    await bunga
      .get(api(`/leave-requests/me/${withFile.body.id}/attachment`))
      .expect(404);

    const withoutFile = await andi
      .post(api('/leave-requests/me'))
      .send({
        kind: 'WFH',
        startDate: '2026-12-09',
        endDate: '2026-12-09',
        reason: 'Renovasi rumah',
      })
      .expect(201);
    expect(withoutFile.body.hasAttachment).toBe(false);
    const none = await andi
      .get(api(`/leave-requests/me/${withoutFile.body.id}/attachment`))
      .expect(404);
    expect(none.body.message).toBe('Pengajuan ini tidak punya lampiran');
  });

  it('hapus foto profil: photoUrl null, object storage dihapus, diulang tetap 200', async () => {
    const andi = await e2e.loginAs('employee');
    const key = await upload(
      andi,
      '/employees/me/photo/upload-url',
      'image/png',
      PNG,
    );
    const confirmed = await andi
      .patch(api('/employees/me/photo'))
      .send({ key })
      .expect(200);
    expect(confirmed.body.photoUrl).toEqual(expect.any(String));

    const removed = await andi.delete(api('/employees/me/photo')).expect(200);
    expect(removed.body).toMatchObject({
      id: e2e.seed.accounts.employee.employeeId,
      photoUrl: null,
    });
    expect(e2e.storage.objects.has(key)).toBe(false);
    await expect(
      e2e.db.auditLog.count({ where: { action: 'employee.photo_delete' } }),
    ).resolves.toBe(1);

    await andi.delete(api('/employees/me/photo')).expect(200);
    const me = await andi.get(api('/employees/me')).expect(200);
    expect(me.body.photoUrl).toBeNull();
  });
});
