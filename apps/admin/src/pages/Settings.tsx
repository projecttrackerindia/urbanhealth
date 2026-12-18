import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { rupees } from '@uh/shared';
import { api } from '@/api/endpoints';
import type { PlatformSettings } from '@/api/types';
import { Card, CardSkeleton, ErrorState, PageHeader } from '@/ui/basics';
import { ConfirmDialog } from '@/ui/dialog';
import { useToast } from '@/ui/toast';
import { useAuth } from '@/auth/AuthContext';

// The form shows rupees, percent and hours; the API stores paise, basis points and hours.
const money = z.coerce.number({ invalid_type_error: 'Enter a number.' }).min(0, 'Cannot be negative.');
const schema = z.object({
  platformFee: money.max(200, 'At most ₹200.'),
  commission: z.coerce.number({ invalid_type_error: 'Enter a number.' }).min(0).max(30, 'At most 30%.'),
  tds: z.coerce.number({ invalid_type_error: 'Enter a number.' }).min(0).max(5, 'At most 5%.'),
  fullHours: z.coerce.number().int('Whole hours only.').min(1).max(72),
  halfHours: z.coerce.number().int('Whole hours only.').min(0).max(72),
  reschedHours: z.coerce.number().int('Whole hours only.').min(0).max(72),
  supportCap: money.max(10000, 'At most ₹10,000.'),
  botCap: money.max(500, 'The bot can never refund above ₹500 (contract).'),
}).refine((v) => v.halfHours < v.fullHours, { path: ['halfHours'], message: 'Must be shorter than the full refund window.' })
  .refine((v) => v.botCap <= v.supportCap, { path: ['botCap'], message: 'Cannot be above the support cap.' });
type Form = z.infer<typeof schema>;

const toForm = (s: PlatformSettings): Form => ({
  platformFee: s.platform_fee_paise / 100, commission: s.commission_default_bps / 100, tds: s.tds_bps / 100,
  fullHours: s.full_refund_hours, halfHours: s.half_refund_hours, reschedHours: s.free_reschedule_hours,
  supportCap: s.support_refund_cap_paise / 100, botCap: s.bot_refund_cap_paise / 100,
});
const toApi = (f: Form): PlatformSettings => ({
  platform_fee_paise: Math.round(f.platformFee * 100), commission_default_bps: Math.round(f.commission * 100), tds_bps: Math.round(f.tds * 100),
  full_refund_hours: f.fullHours, half_refund_hours: f.halfHours, free_reschedule_hours: f.reschedHours,
  support_refund_cap_paise: Math.round(f.supportCap * 100), bot_refund_cap_paise: Math.round(f.botCap * 100),
});

const FIELDS: { k: keyof Form; label: string; unit: string; hint: string }[] = [
  { k: 'platformFee', label: 'Platform fee per online booking', unit: '₹', hint: 'Paid by the customer, kept by Urban Health, includes 18% GST.' },
  { k: 'commission', label: 'Default commission for new partners', unit: '%', hint: 'Taken on the consultation or test fee. Each partner can differ.' },
  { k: 'tds', label: 'TDS under s.194-O', unit: '%', hint: 'Confirm with the CA before changing.' },
  { k: 'fullHours', label: 'Full refund if cancelled at least', unit: 'hours before', hint: 'Patient cancellations: 100% of the fee, platform fee kept.' },
  { k: 'halfHours', label: '50% refund if cancelled at least', unit: 'hours before', hint: 'Below this, no refund.' },
  { k: 'reschedHours', label: 'Free reschedule up to', unit: 'hours before', hint: 'Video and lab bookings, once.' },
  { k: 'supportCap', label: 'Support agent refund cap', unit: '₹', hint: 'Finance and super admins have no cap.' },
  { k: 'botCap', label: 'Claude bot refund cap', unit: '₹', hint: 'Policy refunds only; never above ₹500.' },
];

export function Settings() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['settings'], queryFn: api.settings.get });
  const { register, handleSubmit, formState: { errors, isDirty }, reset } = useForm<Form>({ resolver: zodResolver(schema) });
  const [pending, setPending] = useState<PlatformSettings | null>(null);
  useEffect(() => { if (q.data) reset(toForm(q.data)); }, [q.data, reset]);
  const editable = can('settings.manage');

  return (
    <>
      <PageHeader title="Settings" sub="Platform-wide money and refund rules. Changes apply to new bookings and are saved in the audit log." />
      {q.isPending ? <CardSkeleton lines={8} /> : q.isError ? <Card><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Card> : (
        <form onSubmit={handleSubmit((f) => setPending(toApi(f)))} noValidate className="col" style={{ gap: 14 }}>
          <Card title="Money and refunds">
            <div className="grid-2">
              {FIELDS.map((f) => (
                <div className="field" key={f.k}>
                  <label htmlFor={`st-${f.k}`}>{f.label}</label>
                  <div className="row"><input id={`st-${f.k}`} className="input" style={{ width: 140 }} inputMode="decimal" disabled={!editable} aria-invalid={!!errors[f.k]} {...register(f.k)} /><span className="small muted">{f.unit}</span></div>
                  {errors[f.k] ? <div className="err" role="alert">{errors[f.k]?.message}</div> : <div className="note">{f.hint}</div>}
                </div>
              ))}
            </div>
          </Card>
          {editable && (
            <div className="row">
              <button type="button" className="btn" disabled={!isDirty} onClick={() => q.data && reset(toForm(q.data))}>Discard changes</button>
              <button type="submit" className="btn primary" disabled={!isDirty}>Review and save</button>
            </div>
          )}
        </form>
      )}
      <ConfirmDialog open={!!pending} onOpenChange={(o) => !o && setPending(null)} title="Save settings?" confirmLabel="Save settings" tone="dark" reason
        description={pending && q.data ? <>Changing: {Object.entries(pending).filter(([k, v]) => q.data[k as keyof PlatformSettings] !== v).map(([k, v]) => `${k.replace(/_/g, ' ')} → ${k.endsWith('paise') ? rupees(v) : k.endsWith('bps') ? `${v / 100}%` : v}`).join('; ') || 'nothing'}.</> : ''}
        onConfirm={async (v) => { if (!pending) return; const r = await api.settings.put(pending, v.reason); qc.setQueryData(['settings'], r); toast.success('Settings saved'); }} />
    </>
  );
}
