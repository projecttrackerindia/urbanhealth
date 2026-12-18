// Audited booking actions shared by booking detail and the support inbox.
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { rupees, type BookingMode, type BookingStatus, type BookingType } from '@uh/shared';
import { Modal } from './dialog';
import { useToast } from './toast';
import { api } from '@/api/endpoints';
import { errorMessage } from '@/api/client';
import { MIN_REASON, checkRefund, refundCapPaise } from '@/lib/perm';
import { forceTargets, statusLabel } from '@/lib/booking';
import { useAuth } from '@/auth/AuthContext';
import { StatusChip } from './basics';

const reasonSchema = z.string().trim().min(MIN_REASON, `Write at least ${MIN_REASON} characters. This is saved in the audit log.`).max(500);

export const forceSchema = z.object({ to: z.string().min(1, 'Pick the new status.'), reason: reasonSchema });

export function ForceTransitionDialog({ open, onOpenChange, booking }: {
  open: boolean; onOpenChange: (o: boolean) => void;
  booking: { id: string; code: string; type: BookingType; mode: BookingMode; status: BookingStatus };
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const targets = forceTargets(booking.type, booking.mode, booking.status);
  const { register, handleSubmit, formState: { errors, isSubmitting }, reset, watch } = useForm<z.infer<typeof forceSchema>>({ resolver: zodResolver(forceSchema), defaultValues: { to: '', reason: '' } });
  const [serverErr, setServerErr] = useState<string | null>(null);
  useEffect(() => { if (open) { reset({ to: '', reason: '' }); setServerErr(null); } }, [open, reset]);
  const to = watch('to') as BookingStatus | '';
  const submit = handleSubmit(async (v) => {
    setServerErr(null);
    try {
      await api.bookings.transition(booking.id, v.to as BookingStatus, v.reason.trim());
      // Refetch: the transition response is a slimmer detail than GET /admin/bookings/:id.
      void qc.invalidateQueries({ queryKey: ['booking', booking.id] });
      void qc.invalidateQueries({ queryKey: ['bookings'] });
      void qc.invalidateQueries({ queryKey: ['live'] });
      toast.success(`${booking.code} moved to ${statusLabel(v.to as BookingStatus)}`);
      onOpenChange(false);
    } catch (e) { setServerErr(errorMessage(e)); }
  });
  return (
    <Modal open={open} onOpenChange={(o) => !isSubmitting && onOpenChange(o)} title={`Force status · ${booking.code}`}
      description="Overrides the normal flow. Use only when partners or customers cannot make the move themselves. The patient is notified where the flow says so.">
      <form className="col" onSubmit={submit} noValidate>
        <div className="row small">Now <StatusChip status={booking.status} /></div>
        <div className="field">
          <label htmlFor="ft-to">New status</label>
          <select id="ft-to" className="select" aria-invalid={!!errors.to} {...register('to')}>
            <option value="">Choose…</option>
            {targets.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
          </select>
          {errors.to && <div className="err" role="alert">{errors.to.message}</div>}
        </div>
        {to === 'cancelled_by_clinic' && <div className="callout warn">The patient gets a 100% refund including the platform fee, and counts towards the clinic’s review flag.</div>}
        <div className="field">
          <label htmlFor="ft-reason">Reason (required, saved in the audit log)</label>
          <textarea id="ft-reason" className="textarea" placeholder="e.g. Doctor confirmed on call that the consult finished; app was offline." aria-invalid={!!errors.reason} {...register('reason')} />
          {errors.reason && <div className="err" role="alert">{errors.reason.message}</div>}
        </div>
        {serverErr && <div className="callout danger" role="alert">{serverErr}</div>}
        <div className="actions">
          <button type="button" className="btn" onClick={() => onOpenChange(false)} disabled={isSubmitting}>Cancel</button>
          <button type="submit" className="btn dark" disabled={isSubmitting}>{isSubmitting ? 'Saving…' : 'Force status'}</button>
        </div>
      </form>
    </Modal>
  );
}

export function RefundDialog({ open, onOpenChange, booking, threadId, supportCapPaise }: {
  open: boolean; onOpenChange: (o: boolean) => void; booking: { id: string; code: string; refundablePaise: number }; threadId?: string; supportCapPaise?: number;
}) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const cap = refundCapPaise(user?.role, supportCapPaise);
  const max = Math.min(cap, booking.refundablePaise);
  const schema = z.object({
    amount: z.string().trim().regex(/^\d+(\.\d{1,2})?$/, 'Enter an amount in rupees, like 250 or 250.50.'),
    reason: reasonSchema,
  }).superRefine((v, ctx) => {
    const paise = Math.round(Number(v.amount) * 100);
    const chk = checkRefund(user?.role, paise, booking.refundablePaise, supportCapPaise);
    if (!chk.ok) ctx.addIssue({ code: 'custom', path: ['amount'], message: chk.message });
  });
  const { register, handleSubmit, formState: { errors, isSubmitting }, reset, setValue } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { amount: '', reason: '' } });
  const [serverErr, setServerErr] = useState<string | null>(null);
  useEffect(() => { if (open) { reset({ amount: '', reason: '' }); setServerErr(null); } }, [open, reset]);
  const m = useMutation({ mutationFn: (v: { amountPaise: number; reason: string }) => api.refunds.create({ bookingId: booking.id, threadId, ...v }) });
  const submit = handleSubmit(async (v) => {
    setServerErr(null);
    try {
      const r = await m.mutateAsync({ amountPaise: Math.round(Number(v.amount) * 100), reason: v.reason.trim() });
      void qc.invalidateQueries({ queryKey: ['booking', booking.id] });
      void qc.invalidateQueries({ queryKey: ['refunds'] });
      void qc.invalidateQueries({ queryKey: ['bookings'] });
      if (threadId) void qc.invalidateQueries({ queryKey: ['thread', threadId] });
      toast.success(`Refund of ${rupees(r.amountPaise)} started for ${booking.code}`);
      onOpenChange(false);
    } catch (e) { setServerErr(errorMessage(e)); }
  });
  return (
    <Modal open={open} onOpenChange={(o) => !isSubmitting && onOpenChange(o)} title={`Refund · ${booking.code}`}
      description={<>Left to refund on this booking: <b>{rupees(booking.refundablePaise)}</b>. {Number.isFinite(cap) ? <>Your limit per refund: <b>{rupees(cap)}</b>.</> : 'Your role has no refund limit.'} Refunds go back to the original payment method and cannot be undone.</>}>
      <form className="col" onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="rf-amount">Amount (₹)</label>
          <div className="row">
            <input id="rf-amount" className="input" style={{ flex: 1 }} inputMode="decimal" placeholder="0" aria-invalid={!!errors.amount} {...register('amount')} />
            {max > 0 && <button type="button" className="btn sm" onClick={() => setValue('amount', (max / 100).toFixed(max % 100 ? 2 : 0), { shouldValidate: true })}>Max {rupees(max)}</button>}
          </div>
          {errors.amount && <div className="err" role="alert">{errors.amount.message}</div>}
        </div>
        <div className="field">
          <label htmlFor="rf-reason">Reason (required, shown to finance and saved in the audit log)</label>
          <textarea id="rf-reason" className="textarea" placeholder="e.g. Goodwill: doctor started 40 minutes late" aria-invalid={!!errors.reason} {...register('reason')} />
          {errors.reason && <div className="err" role="alert">{errors.reason.message}</div>}
        </div>
        {serverErr && <div className="callout danger" role="alert">{serverErr}</div>}
        <div className="actions">
          <button type="button" className="btn" onClick={() => onOpenChange(false)} disabled={isSubmitting}>Cancel</button>
          <button type="submit" className="btn primary" disabled={isSubmitting || booking.refundablePaise <= 0}>{isSubmitting ? 'Refunding…' : 'Issue refund'}</button>
        </div>
      </form>
    </Modal>
  );
}
