import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { catalog, hospital } from '@/api/endpoints';
import type { Provider, ProviderInput } from '@/api/types';
import { DataTable, Pager, type ColumnDef } from '@/components/DataTable';
import { Button, Checkbox, Chip, ConfirmDialog, Dialog, Field, Input, PageHeader, Select, Textarea, errorText, useConfirm } from '@/components/ui';
import { useToast } from '@/components/toast';
import { money, paiseFromRupees, rupeesFromPaise } from '@/lib/format';
import { useCursor, useUrlState } from '@/lib/useUrlState';
import { S } from '@/strings';

const rupee = z.coerce.number({ invalid_type_error: 'Enter an amount' }).min(0, 'Cannot be negative').max(100000, 'Too high');
const schema = z.object({
  name: z.string().trim().min(3, 'Name is required'),
  kind: z.enum(['doctor', 'dietitian']),
  qualification: z.string().trim().min(2, 'Qualification is required'),
  registrationNo: z.string().trim().min(3, 'Registration number is required'),
  experienceYears: z.coerce.number().int().min(0).max(70),
  gender: z.enum(['male', 'female', 'other']),
  languages: z.string().trim().min(2, 'Add at least one language'),
  specialtyIds: z.array(z.string()).min(1, 'Pick at least one speciality'),
  clinicFee: rupee, videoFee: rupee,
  freeFollowUpDays: z.coerce.number().int().min(0, '0 turns it off').max(30),
  status: z.enum(['active', 'on_leave', 'inactive']),
  about: z.string().optional(),
});
type Form = z.infer<typeof schema>;
const toForm = (p?: Provider): Form => ({
  name: p?.name ?? '', kind: p?.kind ?? 'doctor', qualification: p?.qualification ?? '', registrationNo: p?.registrationNo ?? '', experienceYears: p?.experienceYears ?? 0,
  gender: p?.gender ?? 'female', languages: (p?.languages ?? ['English']).join(', '), specialtyIds: p?.specialtyIds ?? [],
  clinicFee: p ? Number(rupeesFromPaise(p.clinicFeePaise)) : 500, videoFee: p ? Number(rupeesFromPaise(p.videoFeePaise)) : 400,
  freeFollowUpDays: p?.freeFollowUpDays ?? 7, status: p?.status ?? 'active', about: p?.about ?? '',
});
const toInput = (f: Form): ProviderInput => ({
  name: f.name, kind: f.kind, qualification: f.qualification, registrationNo: f.registrationNo, experienceYears: f.experienceYears, gender: f.gender,
  languages: f.languages.split(',').map((s) => s.trim()).filter(Boolean), specialtyIds: f.specialtyIds, clinicFeePaise: paiseFromRupees(f.clinicFee), videoFeePaise: paiseFromRupees(f.videoFee),
  freeFollowUpDays: f.freeFollowUpDays, status: f.status, about: f.about,
});

export function Doctors() {
  const [f, setF] = useUrlState({ q: '', kind: '', status: '' });
  const cur = useCursor();
  const [sp, setSp] = useSearchParams();
  const qc = useQueryClient();
  const toast = useToast();
  const specs = useQuery({ queryKey: ['specialties'], queryFn: catalog.specialties, staleTime: 3600_000 });
  const q = useQuery({ queryKey: ['hospital', 'providers', f, cur.cursor], queryFn: () => hospital.providers({ ...f, cursor: cur.cursor, limit: 20 }), placeholderData: (p) => p });
  const [editing, setEditing] = useState<Provider | 'new' | null>(null);
  useEffect(() => { if (sp.get('new') === '1') { setEditing('new'); const n = new URLSearchParams(sp); n.delete('new'); setSp(n, { replace: true }); } }, [sp, setSp]);
  const del = useConfirm<Provider>();
  const remove = useMutation({
    mutationFn: (p: Provider) => hospital.deleteProvider(p.id),
    onSuccess: () => { toast.ok('Doctor marked inactive'); del.close(); void qc.invalidateQueries({ queryKey: ['hospital'] }); },
    onError: (e) => toast.error(errorText(e)),
  });
  const specName = (id: string) => specs.data?.find((s) => s.id === id)?.name ?? '';
  const cols: ColumnDef<Provider, any>[] = [
    { header: 'Name', accessorKey: 'name', enableSorting: true, cell: (c) => <div className="stack-sm" style={{ gap: 0 }}><span>{c.getValue()}</span><span className="small muted">{c.row.original.qualification}</span></div> },
    { header: 'Speciality', id: 'spec', cell: (c) => <div className="stack-sm" style={{ gap: 0 }}><span>{c.row.original.specialtyIds.map(specName).join(', ')}</span><span className="small muted">{c.row.original.languages.join(', ')}</span></div> },
    { header: 'Clinic fee', accessorKey: 'clinicFeePaise', enableSorting: true, meta: { right: true }, cell: (c) => <span className="num">{c.row.original.kind === 'dietitian' ? '—' : money(c.getValue())}</span> },
    { header: 'Video fee', accessorKey: 'videoFeePaise', enableSorting: true, meta: { right: true }, cell: (c) => <span className="num">{money(c.getValue())}</span> },
    { header: 'Follow-up', accessorKey: 'freeFollowUpDays', cell: (c) => <span className="nowrap">{c.getValue() ? `${c.getValue()} days free` : 'Off'}</span> },
    { header: 'Status', accessorKey: 'status', cell: (c) => <Chip tone={c.getValue() === 'active' ? 'ok' : c.getValue() === 'on_leave' ? 'warn' : 'neutral'}>{S.status[c.getValue() as 'active']}</Chip> },
    { header: '', id: 'act', cell: (c) => (
      <div className="row" style={{ justifyContent: 'flex-end', gap: 4 }} onClick={(e) => e.stopPropagation()}>
        <Link className="btn link sm" to={`/hospital/schedule?provider=${c.row.original.id}`}>Schedule</Link>
        <Button size="sm" variant="link" onClick={() => setEditing(c.row.original)} aria-label={`Edit ${c.row.original.name}`}>Edit</Button>
        {c.row.original.status !== 'inactive' && <Button size="sm" variant="link" onClick={() => del.ask(c.row.original)} aria-label={`Deactivate ${c.row.original.name}`}>Deactivate</Button>}
      </div>
    ) },
  ];
  return (
    <div className="stack-lg">
      <PageHeader title="Doctors and dietitians" sub={q.data?.total != null ? `${q.data.total} on your team` : undefined} actions={<Button variant="primary" onClick={() => setEditing('new')}>+ Add doctor</Button>} />
      <div className="filters on-bg" role="search">
        <Field label="Search doctors" srLabel>{(id) => <Input id={id} type="search" placeholder="Name or qualification" defaultValue={f.q} onChange={(e) => setF({ q: e.target.value })} />}</Field>
        <Field label="Kind" srLabel>{(id) => <Select id={id} value={f.kind} onChange={(e) => setF({ kind: e.target.value })}><option value="">Doctors and dietitians</option><option value="doctor">Doctors</option><option value="dietitian">Dietitians</option></Select>}</Field>
        <Field label="Status" srLabel>{(id) => <Select id={id} value={f.status} onChange={(e) => setF({ status: e.target.value })}><option value="">All statuses</option><option value="active">Active</option><option value="on_leave">On leave</option><option value="inactive">Inactive</option></Select>}</Field>
      </div>
      <DataTable caption="Doctors" data={q.data?.items} columns={cols} loading={q.isPending} error={q.isError ? q.error : undefined} onRetry={() => q.refetch()} onRowClick={(p) => setEditing(p)} rowKey={(p) => p.id}
        empty={<div className="empty"><h3>No doctors match</h3><Button variant="primary" onClick={() => setEditing('new')}>+ Add doctor</Button></div>} />
      <Pager hasPrev={cur.hasPrev} hasNext={!!q.data?.nextCursor} onPrev={cur.prev} onNext={() => cur.next(q.data!.nextCursor!)} total={q.data?.total} shown={q.data?.items.length ?? 0} />
      {editing && <ProviderDialog provider={editing === 'new' ? undefined : editing} specs={specs.data ?? []} onClose={() => setEditing(null)} />}
      <ConfirmDialog open={del.open} onOpenChange={del.setOpen} danger title={`Deactivate ${del.target?.name ?? ''}?`} confirmLabel="Deactivate" loading={remove.isPending}
        description="Patients will no longer see this doctor. Existing bookings must be moved or cancelled first." onConfirm={() => del.target && remove.mutate(del.target)} />
    </div>
  );
}

function ProviderDialog({ provider, specs, onClose }: { provider?: Provider; specs: { id: string; name: string }[]; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { register, handleSubmit, watch, setValue, setError, formState: { errors } } = useForm<Form>({ resolver: zodResolver(schema) as never, defaultValues: toForm(provider) });
  const kind = watch('kind');
  const chosen = watch('specialtyIds');
  const m = useMutation({
    mutationFn: (f: Form) => (provider ? hospital.updateProvider(provider.id, toInput(f)) : hospital.createProvider(toInput(f))),
    onSuccess: () => { toast.ok(provider ? 'Doctor updated' : 'Doctor added'); void qc.invalidateQueries({ queryKey: ['hospital'] }); onClose(); },
    onError: (e: unknown) => { const fe = (e as { field?: string }).field; if (fe && fe in schema.shape) setError(fe as keyof Form, { message: errorText(e) }); else toast.error(errorText(e)); },
  });
  const visibleSpecs = specs.filter((s) => (kind === 'dietitian' ? s.id === 'sp_diet' || s.name === 'Dietitian' : s.name !== 'Dietitian'));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} wide title={provider ? `Edit ${provider.name}` : 'Add a doctor or dietitian'}>
      <form className="stack" noValidate onSubmit={handleSubmit((f) => m.mutate(f))}>
        <div className="grid-3">
          <Field label="Full name" error={errors.name?.message}>{(id) => <Input id={id} {...register('name')} placeholder="Dr. Firstname Lastname" invalid={!!errors.name} />}</Field>
          <Field label="Kind">{(id) => <Select id={id} {...register('kind')} onChange={(e) => { setValue('kind', e.target.value as Form['kind']); setValue('specialtyIds', []); }}><option value="doctor">Doctor</option><option value="dietitian">Dietitian</option></Select>}</Field>
          <Field label="Gender">{(id) => <Select id={id} {...register('gender')}><option value="female">Female</option><option value="male">Male</option><option value="other">Other</option></Select>}</Field>
          <Field label="Qualification" error={errors.qualification?.message}>{(id) => <Input id={id} {...register('qualification')} invalid={!!errors.qualification} />}</Field>
          <Field label="Registration no." error={errors.registrationNo?.message}>{(id) => <Input id={id} {...register('registrationNo')} invalid={!!errors.registrationNo} />}</Field>
          <Field label="Experience (years)" error={errors.experienceYears?.message}>{(id) => <Input id={id} type="number" min={0} {...register('experienceYears')} />}</Field>
          {kind === 'doctor' && <Field label="Clinic fee (₹)" error={errors.clinicFee?.message}>{(id) => <Input id={id} type="number" min={0} step="1" {...register('clinicFee')} invalid={!!errors.clinicFee} />}</Field>}
          <Field label="Video fee (₹)" error={errors.videoFee?.message}>{(id) => <Input id={id} type="number" min={0} step="1" {...register('videoFee')} invalid={!!errors.videoFee} />}</Field>
          <Field label="Free follow-up within (days)" error={errors.freeFollowUpDays?.message}>{(id) => <Input id={id} type="number" min={0} max={30} {...register('freeFollowUpDays')} />}</Field>
          <Field label="Languages" hint="Comma separated" error={errors.languages?.message}>{(id, d) => <Input id={id} aria-describedby={d} {...register('languages')} invalid={!!errors.languages} />}</Field>
          <Field label="Status">{(id) => <Select id={id} {...register('status')}><option value="active">Active</option><option value="on_leave">On leave</option><option value="inactive">Inactive</option></Select>}</Field>
        </div>
        <fieldset className="stack-sm" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="label" style={{ marginBottom: 6 }}>Specialities</legend>
          <div className="row-wrap">
            {visibleSpecs.map((s) => (
              <Checkbox key={s.id} label={s.name} checked={chosen.includes(s.id)} onChange={(e) => setValue('specialtyIds', e.target.checked ? [...chosen, s.id] : chosen.filter((x) => x !== s.id), { shouldValidate: true })} />
            ))}
          </div>
          {errors.specialtyIds && <div className="err small" role="alert" style={{ color: 'var(--bad-fg)', fontWeight: 700 }}>{errors.specialtyIds.message}</div>}
        </fieldset>
        <Field label="About (shown to patients)">{(id) => <Textarea id={id} rows={2} {...register('about')} />}</Field>
        <div className="actions"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" loading={m.isPending}>{provider ? 'Save changes' : 'Add doctor'}</Button></div>
      </form>
    </Dialog>
  );
}
