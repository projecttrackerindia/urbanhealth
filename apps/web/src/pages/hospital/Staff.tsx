import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import type { Role } from '@uh/shared';
import { hospital } from '@/api/endpoints';
import type { Staff as StaffT } from '@/api/types';
import { useAuth } from '@/auth';
import { DataTable, Pager, type ColumnDef } from '@/components/DataTable';
import { Button, Chip, ConfirmDialog, Dialog, Field, Input, PageHeader, Select, errorText, useConfirm } from '@/components/ui';
import { useToast } from '@/components/toast';
import { date, maskPhone } from '@/lib/format';
import { HOSPITAL_STAFF_ROLES, ROLE_LABEL } from '@/lib/roles';
import { useCursor, useUrlState } from '@/lib/useUrlState';

const schema = z.object({
  name: z.string().trim().min(2, 'Name is required'),
  phone: z.string().trim().regex(/^(\+?91)?[6-9]\d{9}$/, 'Enter a 10-digit Indian mobile number').or(z.literal('')),
  email: z.string().trim().email('Enter a valid email').or(z.literal('')),
  role: z.enum(HOSPITAL_STAFF_ROLES as [Role, ...Role[]]),
}).refine((v) => v.phone || v.email, { message: 'Give a phone number or an email', path: ['phone'] });
type Form = z.infer<typeof schema>;

export function Staff() {
  const [f, setF] = useUrlState({ q: '', role: '', status: '' });
  const cur = useCursor();
  const { user } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['hospital', 'staff', f, cur.cursor], queryFn: () => hospital.staff({ ...f, cursor: cur.cursor, limit: 25 }), placeholderData: (p) => p });
  const [inviting, setInviting] = useState(false);
  const toggle = useConfirm<StaffT>();
  const m = useMutation({
    mutationFn: (s: StaffT) => hospital.setStaffStatus(s.id, s.status === 'active' ? 'disabled' : 'active'),
    onSuccess: (s) => { toggle.close(); toast.ok(s.status === 'disabled' ? `${s.name} can no longer sign in` : `${s.name} re-enabled`); void qc.invalidateQueries({ queryKey: ['hospital', 'staff'] }); },
    onError: (e) => toast.error(errorText(e)),
  });
  const cols: ColumnDef<StaffT, any>[] = [
    { header: 'Name', accessorKey: 'name', enableSorting: true },
    { header: 'Role', accessorKey: 'role', cell: (c) => ROLE_LABEL[c.getValue() as Role] },
    { header: 'Phone', accessorKey: 'phone', cell: (c) => <span className="num">{maskPhone(c.getValue())}</span> },
    { header: 'Email', accessorKey: 'email', cell: (c) => c.getValue() ?? '—' },
    { header: 'Since', accessorKey: 'createdAt', cell: (c) => date(c.getValue()) },
    { header: 'Status', accessorKey: 'status', cell: (c) => <Chip tone={c.getValue() === 'active' ? 'ok' : 'neutral'}>{c.getValue() === 'active' ? 'Active' : 'Disabled'}</Chip> },
    { header: '', id: 'a', cell: (c) => c.row.original.id === user?.id ? <span className="small muted">You</span> : (
      <Button size="sm" variant="ghost" onClick={() => toggle.ask(c.row.original)}>{c.row.original.status === 'active' ? 'Disable' : 'Enable'}</Button>
    ) },
  ];
  return (
    <div className="stack-lg">
      <PageHeader title="Staff and access" sub="Who can sign in to your hospital, and what they can do" actions={<Button variant="primary" onClick={() => setInviting(true)}>+ Invite staff</Button>} />
      <div className="filters on-bg" role="search">
        <Field label="Search staff" srLabel>{(id) => <Input id={id} type="search" placeholder="Name, phone or email" defaultValue={f.q} onChange={(e) => setF({ q: e.target.value })} />}</Field>
        <Field label="Role" srLabel>{(id) => <Select id={id} value={f.role} onChange={(e) => setF({ role: e.target.value })}><option value="">All roles</option>{HOSPITAL_STAFF_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</Select>}</Field>
        <Field label="Status" srLabel>{(id) => <Select id={id} value={f.status} onChange={(e) => setF({ status: e.target.value })}><option value="">Any status</option><option value="active">Active</option><option value="disabled">Disabled</option></Select>}</Field>
      </div>
      <DataTable caption="Staff" data={q.data?.items} columns={cols} loading={q.isPending} error={q.isError ? q.error : undefined} onRetry={() => q.refetch()} rowKey={(s) => s.id} />
      <Pager hasPrev={cur.hasPrev} hasNext={!!q.data?.nextCursor} onPrev={cur.prev} onNext={() => cur.next(q.data!.nextCursor!)} total={q.data?.total} shown={q.data?.items.length ?? 0} />
      {inviting && <InviteDialog onClose={() => setInviting(false)} />}
      <ConfirmDialog open={toggle.open} onOpenChange={toggle.setOpen} danger={toggle.target?.status === 'active'} loading={m.isPending}
        title={toggle.target?.status === 'active' ? `Disable ${toggle.target?.name}?` : `Enable ${toggle.target?.name ?? ''}?`}
        description={toggle.target?.status === 'active' ? 'They are signed out everywhere at once and cannot sign in until you enable them again.' : 'They can sign in again with an OTP.'}
        confirmLabel={toggle.target?.status === 'active' ? 'Disable access' : 'Enable access'} onConfirm={() => toggle.target && m.mutate(toggle.target)} />
    </div>
  );
}

function InviteDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { register, handleSubmit, setError, formState: { errors } } = useForm<Form>({ resolver: zodResolver(schema), defaultValues: { name: '', phone: '', email: '', role: 'front_desk' } });
  const m = useMutation({
    mutationFn: (f: Form) => hospital.inviteStaff({ name: f.name, role: f.role, phone: f.phone ? `+91${f.phone.replace(/\D/g, '').slice(-10)}` : undefined, email: f.email || undefined }),
    onSuccess: (u) => { toast.ok(`${u.name} invited. They sign in with an OTP.`); void qc.invalidateQueries({ queryKey: ['hospital', 'staff'] }); onClose(); },
    onError: (e: unknown) => { const fld = (e as { field?: string }).field; if (fld === 'phone' || fld === 'email' || fld === 'name') setError(fld, { message: errorText(e) }); else toast.error(errorText(e)); },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Invite staff" description="They get a WhatsApp or email message and sign in with a one-time code. No passwords.">
      <form className="stack" noValidate onSubmit={handleSubmit((f) => m.mutate(f))}>
        <Field label="Full name" error={errors.name?.message}>{(id) => <Input id={id} {...register('name')} invalid={!!errors.name} />}</Field>
        <div className="grid-2">
          <Field label="Mobile" error={errors.phone?.message}>{(id) => <Input id={id} inputMode="tel" {...register('phone')} placeholder="98xxx xxxxx" invalid={!!errors.phone} />}</Field>
          <Field label="Email" error={errors.email?.message}>{(id) => <Input id={id} type="email" {...register('email')} invalid={!!errors.email} />}</Field>
        </div>
        <Field label="Role">{(id) => <Select id={id} {...register('role')}>{HOSPITAL_STAFF_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</Select>}</Field>
        <div className="actions"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" loading={m.isPending}>Send invite</Button></div>
      </form>
    </Dialog>
  );
}
