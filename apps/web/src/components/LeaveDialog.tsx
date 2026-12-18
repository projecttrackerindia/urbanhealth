import { useState } from 'react';
import { z } from 'zod';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Button, Dialog, Field, Input, Textarea } from './ui';
import { istToUtc, todayYmd } from '@/lib/format';

const schema = z.object({
  fromDay: z.string().min(1, 'Pick a start date'), fromTime: z.string().min(1),
  toDay: z.string().min(1, 'Pick an end date'), toTime: z.string().min(1),
  reason: z.string().trim().min(2, 'Add a short reason'),
}).refine((v) => istToUtc(v.toDay, v.toTime) > istToUtc(v.fromDay, v.fromTime), { message: 'End must be after start', path: ['toDay'] });
type Form = z.infer<typeof schema>;
export type LeaveInput = { from: string; to: string; reason: string };

/** Leave / holiday form. `onSubmit` gets UTC instants built from IST wall-clock input. */
export function LeaveDialog({ open, onOpenChange, onSubmit, busy, title = 'Add leave or holiday', note }: { open: boolean; onOpenChange: (o: boolean) => void; onSubmit: (v: LeaveInput) => void; busy?: boolean; title?: string; note?: string }) {
  const t = todayYmd();
  const { register, handleSubmit, formState: { errors }, reset } = useForm<Form>({ resolver: zodResolver(schema), defaultValues: { fromDay: t, fromTime: '00:00', toDay: t, toTime: '23:59', reason: '' } });
  const [, force] = useState(0);
  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) { reset(); force((x) => x + 1); } }} title={title} description={note}>
      <form className="stack" onSubmit={handleSubmit((v) => onSubmit({ from: istToUtc(v.fromDay, v.fromTime), to: istToUtc(v.toDay, v.toTime), reason: v.reason }))} noValidate>
        <div className="grid-2">
          <Field label="From date" error={errors.fromDay?.message}>{(id) => <Input id={id} type="date" {...register('fromDay')} />}</Field>
          <Field label="From time">{(id) => <Input id={id} type="time" {...register('fromTime')} />}</Field>
          <Field label="To date" error={errors.toDay?.message}>{(id) => <Input id={id} type="date" {...register('toDay')} invalid={!!errors.toDay} />}</Field>
          <Field label="To time">{(id) => <Input id={id} type="time" {...register('toTime')} />}</Field>
        </div>
        <Field label="Reason" error={errors.reason?.message}>{(id) => <Textarea id={id} rows={2} {...register('reason')} placeholder="Conference, personal leave, public holiday…" invalid={!!errors.reason} />}</Field>
        <div className="actions"><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit" variant="primary" loading={busy}>Apply leave</Button></div>
      </form>
    </Dialog>
  );
}
