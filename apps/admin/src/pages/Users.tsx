import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { api } from '@/api/endpoints';
import type { UhRole, User } from '@/api/types';
import { Card, Chip, Empty, ErrorState, PageHeader, TableSkeleton } from '@/ui/basics';
import { ConfirmDialog, Modal } from '@/ui/dialog';
import { useToast } from '@/ui/toast';
import { useAuth } from '@/auth/AuthContext';
import { ROLE_LABEL, PERMISSIONS } from '@/lib/perm';
import { ago, fmtDate } from '@/lib/time';
import { errorMessage } from '@/api/client';

const ROLES: UhRole[] = ['uh_ops', 'uh_support', 'uh_finance', 'uh_super'];
const ROLE_HELP: Record<UhRole, string> = {
  uh_ops: 'Live bookings, overrides, partner onboarding, diet library',
  uh_support: 'Support inbox and refunds up to ₹2,000',
  uh_finance: 'Settlements, payouts, refunds of any size, commission',
  uh_super: 'Everything, plus team and settings',
};

const inviteSchema = z.object({
  name: z.string().trim().min(2, 'Enter a name.'),
  email: z.string().trim().email('Enter a valid email.'),
  phone: z.string().trim().regex(/^$|^(\+?91)?[6-9]\d{9}$/, 'Enter a 10-digit Indian mobile number or leave empty.'),
  role: z.enum(['uh_ops', 'uh_support', 'uh_finance', 'uh_super']),
});

type Act = { kind: 'role'; u: User } | { kind: 'status'; u: User } | null;

export function Users() {
  const { user: me } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['users'], queryFn: api.users.list });
  const [invite, setInvite] = useState(false);
  const [act, setAct] = useState<Act>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: ['users'] });

  return (
    <>
      <PageHeader title="Team" sub="Urban Health staff who can sign in to this console. Only super admins can change this page."
        actions={<button className="btn primary" onClick={() => setInvite(true)}>+ Invite person</button>} />
      {q.isPending ? <TableSkeleton cols={6} rows={5} /> : q.isError ? <Card><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Card> : q.data.items.length === 0 ? <Card><Empty title="No staff yet" /></Card> : (
        <div className="table-wrap auto">
          <table className="t">
            <caption className="sr-only">Team</caption>
            <thead><tr><th scope="col">Name</th><th scope="col">Contact</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col">Last active</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {q.data.items.map((u) => (
                <tr key={u.id}>
                  <th scope="row">{u.name}{u.id === me?.id && <span className="muted"> (you)</span>}<div className="small muted">since {fmtDate(u.createdAt)}</div></th>
                  <td>{u.email}<div className="small muted">{u.phone ?? '—'}</div></td>
                  <td><Chip tone={u.role === 'uh_super' ? 'purple' : 'navy'}>{ROLE_LABEL[u.role as UhRole]}</Chip></td>
                  <td><Chip tone={u.status === 'active' ? 'green' : 'grey'}>{u.status === 'active' ? 'Active' : 'Disabled'}</Chip></td>
                  <td className="nowrap">{u.lastActiveAt ? ago(u.lastActiveAt) : 'Never'}</td>
                  <td>{u.id !== me?.id && <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
                    <button className="btn sm" onClick={() => setAct({ kind: 'role', u })}>Change role</button>
                    <button className={`btn sm ${u.status === 'active' ? 'danger' : 'dark'}`} onClick={() => setAct({ kind: 'status', u })}>{u.status === 'active' ? 'Disable' : 'Enable'}</button>
                  </div>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Card title="What each role can do">
        <div className="grid-2">{ROLES.map((r) => <div key={r} className="callout"><b>{ROLE_LABEL[r]}</b><div className="small muted" style={{ marginTop: 4 }}>{ROLE_HELP[r]} · {Object.values(PERMISSIONS).filter((v) => v.includes(r)).length} permissions</div></div>)}</div>
      </Card>
      <InviteDialog open={invite} onOpenChange={setInvite} onDone={(n) => { refresh(); toast.success(`Invite sent to ${n}`); }} />
      <RoleDialog act={act?.kind === 'role' ? act.u : null} onClose={() => setAct(null)} onDone={() => { refresh(); toast.success('Role changed'); }} />
      <ConfirmDialog open={act?.kind === 'status'} onOpenChange={(o) => !o && setAct(null)} tone={act?.u.status === 'active' ? 'danger' : 'dark'}
        title={act?.u.status === 'active' ? `Disable ${act?.u.name}?` : `Enable ${act?.u.name}?`} confirmLabel={act?.u.status === 'active' ? 'Disable' : 'Enable'}
        description={act?.u.status === 'active' ? 'They are signed out everywhere and cannot sign in again until enabled.' : 'They can sign in again with an OTP.'} reason
        onConfirm={async (v) => { if (act?.kind !== 'status') return; await api.users.update(act.u.id, { status: act.u.status === 'active' ? 'disabled' : 'active', reason: v.reason }); refresh(); toast.success('Access updated'); }} />
    </>
  );
}

function InviteDialog({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; onDone: (name: string) => void }) {
  const { register, handleSubmit, formState: { errors, isSubmitting }, reset } = useForm<z.infer<typeof inviteSchema>>({ resolver: zodResolver(inviteSchema), defaultValues: { name: '', email: '', phone: '', role: 'uh_support' } });
  const [serverErr, setServerErr] = useState<string | null>(null);
  const submit = handleSubmit(async (v) => {
    setServerErr(null);
    try { await api.users.invite({ name: v.name, email: v.email, phone: v.phone || undefined, role: v.role }); onDone(v.name); reset(); onOpenChange(false); } catch (e) { setServerErr(errorMessage(e)); }
  });
  return (
    <Modal open={open} onOpenChange={(o) => { if (!isSubmitting) { onOpenChange(o); if (!o) { reset(); setServerErr(null); } } }} title="Invite a team member" description="They sign in with a one-time code sent to this email or phone.">
      <form className="col" onSubmit={submit} noValidate>
        <div className="field"><label htmlFor="iv-name">Name</label><input id="iv-name" className="input" aria-invalid={!!errors.name} {...register('name')} />{errors.name && <div className="err" role="alert">{errors.name.message}</div>}</div>
        <div className="field"><label htmlFor="iv-email">Work email</label><input id="iv-email" type="email" className="input" aria-invalid={!!errors.email} {...register('email')} />{errors.email && <div className="err" role="alert">{errors.email.message}</div>}</div>
        <div className="field"><label htmlFor="iv-phone">Mobile (optional)</label><input id="iv-phone" className="input" inputMode="tel" aria-invalid={!!errors.phone} {...register('phone')} />{errors.phone && <div className="err" role="alert">{errors.phone.message}</div>}</div>
        <div className="field"><label htmlFor="iv-role">Role</label>
          <select id="iv-role" className="select" {...register('role')}>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]} — {ROLE_HELP[r]}</option>)}</select></div>
        {serverErr && <div className="callout danger" role="alert">{serverErr}</div>}
        <div className="actions"><button type="button" className="btn" onClick={() => onOpenChange(false)} disabled={isSubmitting}>Cancel</button><button type="submit" className="btn primary" disabled={isSubmitting}>{isSubmitting ? 'Inviting…' : 'Send invite'}</button></div>
      </form>
    </Modal>
  );
}

function RoleDialog({ act, onClose, onDone }: { act: User | null; onClose: () => void; onDone: () => void }) {
  const [role, setRole] = useState<UhRole>('uh_support');
  return (
    <ConfirmDialog open={!!act} onOpenChange={(o) => { if (!o) onClose(); }} title={`Change role · ${act?.name ?? ''}`} confirmLabel="Change role" tone="dark" reason
      description="Takes effect on their next page load."
      onConfirm={async (v) => { if (!act) return; await api.users.update(act.id, { role, reason: v.reason }); onDone(); }}>
      <RoleSelect initial={act?.role as UhRole} onChange={setRole} />
    </ConfirmDialog>
  );
}

function RoleSelect({ initial, onChange }: { initial?: UhRole; onChange: (r: UhRole) => void }) {
  const [v, setV] = useState<UhRole>(initial ?? 'uh_support');
  useEffect(() => { onChange(initial ?? 'uh_support'); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="field"><label htmlFor="role-new">New role</label>
      <select id="role-new" className="select" value={v} onChange={(e) => { setV(e.target.value as UhRole); onChange(e.target.value as UhRole); }}>
        {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
      </select>
      <div className="note">{ROLE_HELP[v]}</div>
    </div>
  );
}
