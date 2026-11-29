import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { PageHeader, Card, Button, useToast } from '../ui';
import { FormNotice } from '../LoginPage';
import { errorMessage } from '../../api/client';
import { checkUnique, identityConflict, suggestNip, useCreateEmployee, useMasterData } from '../../lib/hr';
import {
  EmployeeFields, SalaryFields, emptyEmployee, emptySalary, focusFirstError, validateEmployee, validateSalary,
} from './EmployeeFields';

/** Pesan setelah karyawan dibuat: status undangan + bagian yang gagal disimpan (jika ada). */
function createdToast({ email, invitationSent, incomplete }) {
  const invite = invitationSent ? `Undangan dikirim ke ${email}.` : 'Email undangan gagal dikirim.';
  if (incomplete.length === 0) return { text: `Karyawan ditambahkan. ${invite}`, type: 'success' };
  return { text: `Karyawan ditambahkan, tetapi ${incomplete.join(' dan ')} gagal disimpan. Lengkapi di halaman ini. ${invite}`, type: 'error' };
}

export default function EmployeeCreatePage() {
  const navigate = useNavigate();
  const master = useMasterData();
  const create = useCreateEmployee();
  const [toast, toastNode] = useToast();
  const [values, setValues] = useState({ ...emptyEmployee, ...emptySalary });
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [suggesting, setSuggesting] = useState(false);

  const set = (key, value) => {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => (e[key] ? { ...e, [key]: null } : e));
  };

  const handleSuggestNip = async () => {
    const year = (values.join_date || new Date().toISOString()).slice(0, 4);
    setSuggesting(true);
    try {
      set('nip', await suggestNip(year));
    } catch {
      toast('NIP otomatis gagal dibuat.', 'error');
    } finally {
      setSuggesting(false);
    }
  };

  const handleSubmit = async (ev) => {
    ev.preventDefault();
    if (saving) return;
    setServerError(null);
    const nip = values.nip.trim().toUpperCase();
    const email = values.email.trim().toLowerCase();
    const next = { ...validateEmployee(values), ...validateSalary(values) };
    if (!next.nip && !next.email) {
      try {
        Object.assign(next, Object.fromEntries(Object.entries(await checkUnique({ nip, email })).filter(([, m]) => m)));
      } catch { /* server tetap memvalidasi */ }
    }
    setErrors(next);
    if (focusFirstError(next)) return;

    setSaving(true);
    try {
      const res = await create.mutateAsync(values);
      navigate(`/hr/karyawan/${res.id}`, { state: { toast: createdToast(res) } });
    } catch (err) {
      const conflict = identityConflict(err);
      if (conflict) {
        setErrors((e) => ({ ...e, ...conflict }));
        focusFirstError(conflict);
      } else {
        setServerError(errorMessage(err, 'Karyawan gagal disimpan. Coba lagi.'));
      }
      setSaving(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => navigate('/hr/karyawan')}
        className="mb-4 inline-flex items-center gap-1.5 text-[13px] font-medium text-muted hover:text-fg"
      >
        <ArrowLeft size={16} aria-hidden="true" /> Data karyawan
      </button>
      <PageHeader title="Tambah karyawan" description="Akun login dibuat otomatis. Karyawan membuat kata sandi sendiri lewat link undangan." />

      {master.error && <div className="mb-4"><FormNotice>Master data gagal dimuat. Muat ulang halaman.</FormNotice></div>}

      <form onSubmit={handleSubmit} noValidate>
        <Card>
          <EmployeeFields
            values={values}
            set={set}
            errors={errors}
            master={master}
            onSuggestNip={handleSuggestNip}
            suggesting={suggesting}
          />
          <SalaryFields values={values} set={set} errors={errors} />

          <div className="flex flex-col gap-4 border-t border-line px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            {/* API selalu mengirim undangan; opsi lewati undangan belum ada (sendInvite). */}
            <p className="text-sm">
              Email undangan dikirim otomatis
              <span className="block text-xs text-faint">Karyawan membuat kata sandi lewat link di email tersebut.</span>
            </p>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => navigate('/hr/karyawan')} disabled={saving}>Batal</Button>
              <Button type="submit" disabled={saving || master.loading} aria-busy={saving || undefined}>
                {saving && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                {saving ? 'Menyimpan…' : 'Simpan karyawan'}
              </Button>
            </div>
          </div>
          {serverError && <div className="px-5 pb-4"><FormNotice>{serverError}</FormNotice></div>}
        </Card>
      </form>
      {toastNode}
    </>
  );
}
