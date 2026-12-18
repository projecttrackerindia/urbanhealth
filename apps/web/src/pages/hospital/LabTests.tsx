import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { hospital } from '@/api/endpoints';
import type { LabTest, LabTestInput } from '@/api/types';
import { DataTable, Pager, type ColumnDef } from '@/components/DataTable';
import { Button, Checkbox, Chip, ConfirmDialog, Dialog, Field, Input, PageHeader, errorText, useConfirm } from '@/components/ui';
import { useToast } from '@/components/toast';
import { money, paiseFromRupees, rupeesFromPaise } from '@/lib/format';
import { useCursor, useUrlState } from '@/lib/useUrlState';

const schema = z.object({
  name: z.string().trim().min(2, 'Name is required'), code: z.string().trim().min(2, 'Code is required').max(12),
  includes: z.string().trim().min(1, 'List what the test includes'), sampleType: z.string().trim().min(2, 'Sample type is required'),
  fastingHours: z.coerce.number().int().min(0).max(24), price: z.coerce.number().positive('Price must be more than ₹0').max(100000),
  homeCollection: z.boolean(), tatHours: z.coerce.number().int().min(1, 'At least 1 hour').max(720),
});
type Form = z.infer<typeof schema>;

export function LabTests() {
  const [f, setF] = useUrlState({ q: '' });
  const cur = useCursor();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['hospital', 'lab-tests', f, cur.cursor], queryFn: () => hospital.labTests({ ...f, cursor: cur.cursor, limit: 25 }), placeholderData: (p) => p });
  const [editing, setEditing] = useState<LabTest | 'new' | null>(null);
  const del = useConfirm<LabTest>();
  const remove = useMutation({
    mutationFn: (t: LabTest) => hospital.deleteLabTest(t.id),
    onSuccess: () => { del.close(); toast.ok('Test removed'); void qc.invalidateQueries({ queryKey: ['hospital', 'lab-tests'] }); },
    onError: (e) => toast.error(errorText(e)),
  });
  const cols: ColumnDef<LabTest, any>[] = [
    { header: 'Test', accessorKey: 'name', enableSorting: true, cell: (c) => <div className="stack-sm" style={{ gap: 0 }}><span>{c.getValue()}</span><span className="small muted">{c.row.original.includes.join(', ')}</span></div> },
    { header: 'Code', accessorKey: 'code' },
    { header: 'Sample', accessorKey: 'sampleType' },
    { header: 'Fasting', accessorKey: 'fastingHours', cell: (c) => (c.getValue() ? `${c.getValue()} h` : 'No') },
    { header: 'Report in', accessorKey: 'tatHours', enableSorting: true, cell: (c) => `${c.getValue()} h` },
    { header: 'Home', accessorKey: 'homeCollection', cell: (c) => <Chip tone={c.getValue() ? 'ok' : 'neutral'}>{c.getValue() ? 'Home + lab' : 'Lab only'}</Chip> },
    { header: 'Price', accessorKey: 'priceP', enableSorting: true, meta: { right: true }, cell: (c) => <span className="num">{money(c.getValue())}</span> },
    { header: '', id: 'a', cell: (c) => (
      <div className="row" style={{ justifyContent: 'flex-end', gap: 4 }} onClick={(e) => e.stopPropagation()}>
        <Button size="sm" variant="link" onClick={() => setEditing(c.row.original)} aria-label={`Edit ${c.row.original.name}`}>Edit</Button>
        <Button size="sm" variant="link" onClick={() => del.ask(c.row.original)} aria-label={`Delete ${c.row.original.name}`}>Delete</Button>
      </div>
    ) },
  ];
  return (
    <div className="stack-lg">
      <PageHeader title="Lab tests" sub={q.data?.total != null ? `${q.data.total} tests` : undefined} actions={<Button variant="primary" onClick={() => setEditing('new')}>+ Add test</Button>} />
      <div className="filters on-bg" role="search">
        <Field label="Search tests" srLabel>{(id) => <Input id={id} type="search" placeholder="Test name, code or parameter" defaultValue={f.q} onChange={(e) => setF({ q: e.target.value })} />}</Field>
      </div>
      <DataTable caption="Lab tests" data={q.data?.items} columns={cols} loading={q.isPending} error={q.isError ? q.error : undefined} onRetry={() => q.refetch()} onRowClick={setEditing} rowKey={(t) => t.id}
        empty={<div className="empty"><h3>No tests yet</h3><Button variant="primary" onClick={() => setEditing('new')}>+ Add test</Button></div>} />
      <Pager hasPrev={cur.hasPrev} hasNext={!!q.data?.nextCursor} onPrev={cur.prev} onNext={() => cur.next(q.data!.nextCursor!)} total={q.data?.total} shown={q.data?.items.length ?? 0} />
      {editing && <TestDialog test={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog open={del.open} onOpenChange={del.setOpen} danger title={`Delete ${del.target?.name ?? ''}?`} confirmLabel="Delete test" loading={remove.isPending}
        description="Patients can no longer book this test. Existing bookings are not affected." onConfirm={() => del.target && remove.mutate(del.target)} />
    </div>
  );
}

function TestDialog({ test, onClose }: { test?: LabTest; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { register, handleSubmit, formState: { errors } } = useForm<Form>({
    resolver: zodResolver(schema) as never,
    defaultValues: { name: test?.name ?? '', code: test?.code ?? '', includes: test?.includes.join(', ') ?? '', sampleType: test?.sampleType ?? 'Blood', fastingHours: test?.fastingHours ?? 0,
      price: test ? Number(rupeesFromPaise(test.priceP)) : 0, homeCollection: test?.homeCollection ?? true, tatHours: test?.tatHours ?? 24 },
  });
  const m = useMutation({
    mutationFn: (f: Form) => {
      const b: LabTestInput = { name: f.name, code: f.code.toUpperCase(), includes: f.includes.split(',').map((s) => s.trim()).filter(Boolean), sampleType: f.sampleType, fastingHours: f.fastingHours, priceP: paiseFromRupees(f.price), homeCollection: f.homeCollection, tatHours: f.tatHours };
      return test ? hospital.updateLabTest(test.id, b) : hospital.createLabTest(b);
    },
    onSuccess: () => { toast.ok(test ? 'Test updated' : 'Test added'); void qc.invalidateQueries({ queryKey: ['hospital', 'lab-tests'] }); onClose(); },
    onError: (e) => toast.error(errorText(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} wide title={test ? `Edit ${test.name}` : 'Add a lab test'}>
      <form className="stack" noValidate onSubmit={handleSubmit((f) => m.mutate(f))}>
        <div className="grid-3">
          <Field label="Test name" error={errors.name?.message}>{(id) => <Input id={id} {...register('name')} invalid={!!errors.name} />}</Field>
          <Field label="Code" error={errors.code?.message}>{(id) => <Input id={id} {...register('code')} invalid={!!errors.code} />}</Field>
          <Field label="Price (₹)" error={errors.price?.message}>{(id) => <Input id={id} type="number" min={0} {...register('price')} invalid={!!errors.price} />}</Field>
          <Field label="Sample type" error={errors.sampleType?.message}>{(id) => <Input id={id} {...register('sampleType')} />}</Field>
          <Field label="Fasting (hours)" error={errors.fastingHours?.message}>{(id) => <Input id={id} type="number" min={0} max={24} {...register('fastingHours')} />}</Field>
          <Field label="Report in (hours)" error={errors.tatHours?.message}>{(id) => <Input id={id} type="number" min={1} {...register('tatHours')} invalid={!!errors.tatHours} />}</Field>
        </div>
        <Field label="Includes" hint="Comma separated parameters" error={errors.includes?.message}>{(id, d) => <Input id={id} aria-describedby={d} {...register('includes')} invalid={!!errors.includes} />}</Field>
        <Checkbox label="Available for home collection" {...register('homeCollection')} />
        <div className="actions"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" loading={m.isPending}>{test ? 'Save changes' : 'Add test'}</Button></div>
      </form>
    </Dialog>
  );
}
