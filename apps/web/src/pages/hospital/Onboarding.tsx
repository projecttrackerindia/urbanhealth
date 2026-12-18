import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { hospital, toE164 } from '@/api/endpoints';
import type { DocumentKind, OnboardingState, PartnerDocument } from '@/api/types';
import { Button, Checkbox, Chip, ErrorState, Field, Input, PageSkeleton, Select, Textarea, errorText, type Tone } from '@/components/ui';
import { useToast } from '@/components/toast';
import { useUrlState } from '@/lib/useUrlState';
import { date, pct } from '@/lib/format';
import { S } from '@/strings';

const STEPS = ['Hospital details', 'Licences and registrations', 'Doctors', 'Lab', 'Bank and GST', 'Agreement'];
type StepProps = { state: OnboardingState; save: (data: Record<string, unknown>, submit: boolean) => Promise<void>; busy: boolean; back: () => void; draft: Record<string, unknown> };


export function Onboarding() {
  const q = useQuery({ queryKey: ['hospital', 'onboarding'], queryFn: hospital.onboarding });
  const qc = useQueryClient();
  const toast = useToast();
  const [{ step }, setUrl] = useUrlState({ step: '' });
  const m = useMutation({
    mutationFn: (v: { step: number; data: Record<string, unknown> }) => hospital.saveStep(v.step, v.data),
    onSuccess: (s) => { qc.setQueryData(['hospital', 'onboarding'], s); void qc.invalidateQueries({ queryKey: ['hospital', 'dashboard'] }); },
  });
  if (q.isPending) return <PageSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const st = q.data;
  const firstOpen = st.steps.find((x) => !x.done)?.step ?? 6;
  const cur = Number(step) || firstOpen;
  const go = (n: number) => setUrl({ step: String(n) });
  const save = async (data: Record<string, unknown>, submit: boolean) => {
    if (!submit) { // PUT ?draft=1: stored by the API as-is; bank numbers are never part of a draft
      try { qc.setQueryData(['hospital', 'onboarding'], await hospital.saveDraft(cur, data)); toast.info('Saved. You can come back any time.'); } catch (e) { toast.error(errorText(e)); }
      return;
    }
    try {
      if (cur === 2) { // documents are registered as they upload; continuing only needs the required ones
        if (!st.steps.find((x) => x.step === 2)?.done) throw new Error('Upload the clinical establishment registration first.');
      } else await m.mutateAsync({ step: cur, data });
      toast.ok(cur === 6 ? 'Application sent for review' : `${STEPS[cur - 1]} saved`);
      if (cur < 6) go(cur + 1);
    } catch (e) { toast.error(errorText(e)); throw e; }
  };
  const locked = st.hospital.status === 'in_review';
  const props: StepProps = { state: st, save, busy: m.isPending, back: () => go(Math.max(1, cur - 1)), draft: st.drafts[cur] ?? {} };
  const statusTone: Record<string, Tone> = { draft: 'neutral', in_review: 'warn', live: 'ok', paused: 'warn', rejected: 'bad' };

  return (
    <div className="stack-lg">
      <div className="card" style={{ padding: 0, flexDirection: 'row', overflow: 'hidden', gap: 0, flexWrap: 'wrap' }}>
        <aside style={{ flex: '0 0 280px', padding: '26px 18px', background: 'var(--sidebar-grad)', color: '#fff', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="eyebrow" style={{ color: 'var(--on-dark-muted)' }}>Join as a hospital</div>
          <div className="row between"><strong>{st.hospital.name}</strong><Chip tone={statusTone[st.hospital.status]}>{st.hospital.status.replace('_', ' ')}</Chip></div>
          <nav className="stepper" aria-label="Onboarding steps">
            {STEPS.map((s, i) => {
              const n = i + 1; const done = st.steps.find((x) => x.step === n)?.done ?? false;
              return (
                <button key={s} className={`${done ? 'done' : ''} ${n === cur ? 'cur' : ''}`} aria-current={n === cur ? 'step' : undefined} onClick={() => go(n)}>
                  <span className="n" aria-hidden="true">{done ? '✓' : n}</span><span>{s}{done && <span className="sr-only"> (done)</span>}</span>
                </button>
              );
            })}
          </nav>
          <div className="small" style={{ marginTop: 'auto', color: 'var(--on-dark-muted)', fontWeight: 600 }}>Need help? Our partner team replies on WhatsApp within a working day.</div>
        </aside>
        <div className="stack-lg" style={{ padding: 28, flex: '1 1 360px', minWidth: 0 }}>
          <div className="stack-sm"><div className="eyebrow">Step {cur} of 6</div><h1>{STEPS[cur - 1]}</h1></div>
          {locked && <div className="note info" role="status">Your application is in review. Our partner team usually replies within 2 working days; changes are locked until then.</div>}
          {st.hospital.rejectReason && <div className="note bad" role="alert">Changes requested: {st.hospital.rejectReason}</div>}
          {cur === 1 && <Details {...props} />}
          {cur === 2 && <Licences {...props} />}
          {cur === 3 && <DoctorsStep {...props} />}
          {cur === 4 && <LabStep {...props} />}
          {cur === 5 && <Bank {...props} />}
          {cur === 6 && <Agreement {...props} />}
        </div>
      </div>
    </div>
  );
}

function Actions({ busy, back, onLater, first, submitLabel = 'Save and continue' }: { busy: boolean; back: () => void; onLater: () => void; first?: boolean; submitLabel?: string }) {
  return (
    <div className="row-wrap" style={{ justifyContent: 'flex-end', marginTop: 8 }}>
      {!first && <Button variant="ghost" onClick={back}>Back</Button>}
      <Button variant="outline" onClick={onLater} disabled={busy}>Save for later</Button>
      <Button type="submit" variant="primary" size="lg" loading={busy}>{submitLabel}</Button>
    </div>
  );
}
const swallow = (p: Promise<void>) => { p.catch(() => {}); };

function Details({ state, save, busy, back, draft }: StepProps) {
  const d = draft as Record<string, string>;
  const { register, handleSubmit, getValues, formState: { errors } } = useForm({ defaultValues: {
    name: d.name ?? state.hospital.name, type: d.type ?? state.hospital.type, city: d.city ?? state.hospital.city, area: d.area ?? state.hospital.area,
    phone: d.phone ?? '', email: d.email ?? '', about: d.about ?? state.hospital.about ?? '',
    branchName: d.branchName ?? 'Main branch', line1: d.line1 ?? '', pincode: d.pincode ?? '' } });
  return (
    <form className="stack" noValidate onSubmit={handleSubmit((v) => swallow(save({
      name: v.name, type: v.type, city: v.city, area: v.area, about: v.about || undefined, phone: v.phone ? toE164(v.phone) : undefined, email: v.email || undefined,
      branch: { name: v.branchName, line1: v.line1, area: v.area, city: v.city, pincode: v.pincode, phone: v.phone ? toE164(v.phone) : undefined },
    }, true)))}>
      <div className="grid-2">
        <Field label="Hospital or clinic name" error={errors.name?.message}>{(id) => <Input id={id} {...register('name', { required: 'Name is required', minLength: { value: 2, message: 'Name is required' } })} invalid={!!errors.name} />}</Field>
        <Field label="Type">{(id) => <Select id={id} {...register('type')}><option value="hospital">Hospital</option><option value="clinic">Clinic</option><option value="lab">Diagnostic lab</option><option value="diet_center">Diet centre</option></Select>}</Field>
        <Field label="City" error={errors.city?.message}>{(id) => <Input id={id} {...register('city', { required: 'City is required' })} invalid={!!errors.city} />}</Field>
        <Field label="Area" error={errors.area?.message}>{(id) => <Input id={id} {...register('area', { required: 'Area is required' })} invalid={!!errors.area} />}</Field>
        <Field label="Reception phone" error={errors.phone?.message}>{(id) => <Input id={id} inputMode="tel" {...register('phone', { pattern: { value: /^\+?[0-9 ]{10,14}$/, message: 'Enter a valid phone number' } })} invalid={!!errors.phone} />}</Field>
        <Field label="Email (optional)" error={errors.email?.message}>{(id) => <Input id={id} type="email" {...register('email', { pattern: { value: /^\S+@\S+\.\S+$/, message: 'Enter a valid email' } })} invalid={!!errors.email} />}</Field>
      </div>
      <fieldset className="stack-sm" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="label" style={{ marginBottom: 6 }}>Main branch address</legend>
        <div className="grid-3">
          <Field label="Branch name" error={errors.branchName?.message}>{(id) => <Input id={id} {...register('branchName', { required: 'Branch name is required' })} invalid={!!errors.branchName} />}</Field>
          <Field label="Street address" error={errors.line1?.message}>{(id) => <Input id={id} {...register('line1', { required: 'Street address is required' })} invalid={!!errors.line1} />}</Field>
          <Field label="Pincode" error={errors.pincode?.message}>{(id) => <Input id={id} inputMode="numeric" {...register('pincode', { required: 'Pincode is required', pattern: { value: /^\d{6}$/, message: '6 digits' } })} invalid={!!errors.pincode} />}</Field>
        </div>
      </fieldset>
      <Field label="About (shown to patients)">{(id) => <Textarea id={id} rows={3} {...register('about')} />}</Field>
      <Actions first busy={busy} back={back} onLater={() => swallow(save(getValues(), false))} />
    </form>
  );
}

const DOC_ROWS: { kind: DocumentKind; hint: string; required: (t: string) => boolean }[] = [
  { kind: 'clinical_establishment', hint: 'Required · PDF or photo', required: () => true },
  { kind: 'lab_accreditation', hint: 'Required if you offer lab tests', required: (t) => t === 'lab' },
  { kind: 'gst', hint: 'Checked against the GST portal', required: () => false },
  { kind: 'pan', hint: 'Required for payouts and tax reports', required: () => true },
  { kind: 'cancelled_cheque', hint: 'For bank verification (penny drop)', required: () => false },
];
const DOC_TONE: Record<string, Tone> = { verified: 'ok', uploaded: 'warn', rejected: 'bad', missing: 'neutral' };

function Licences({ state, save, busy, back }: StepProps) {
  const qc = useQueryClient();
  const toast = useToast();
  const [uploading, setUploading] = useState<DocumentKind | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef<DocumentKind | null>(null);
  const upload = async (kind: DocumentKind, file: File) => {
    if (file.size > 10 * 1024 * 1024) { toast.error('File is larger than 10 MB.'); return; }
    if (!/pdf|image\//.test(file.type)) { toast.error('Upload a PDF or a photo.'); return; }
    setUploading(kind);
    try {
      await hospital.uploadDocument(kind, file);
      await qc.invalidateQueries({ queryKey: ['hospital', 'onboarding'] });
      toast.ok(`${S.docs[kind]} uploaded`);
    } catch (e) { toast.error(errorText(e)); } finally { setUploading(null); }
  };
  const byKind = (k: DocumentKind): PartnerDocument | undefined => state.documents.find((d) => d.kind === k);
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); swallow(save({}, true)); }}>
      <p className="muted" style={{ margin: 0, fontWeight: 600 }}>Upload clear copies. Our partner team checks each one, usually within 2 working days. You can save and come back.</p>
      <input ref={input} type="file" accept="application/pdf,image/*" className="sr-only" tabIndex={-1} aria-hidden="true"
        onChange={(e) => { const f = e.target.files?.[0]; if (f && pending.current) void upload(pending.current, f); e.target.value = ''; }} />
      {DOC_ROWS.map((r) => {
        const d = byKind(r.kind); const st = d?.status ?? 'missing';
        return (
          <div key={r.kind} className="card flat tight" style={{ background: 'var(--surface-2)', flexDirection: 'row', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
            <div className="grow stack-sm" style={{ gap: 2 }}>
              <div className="row" style={{ gap: 8 }}><strong>{S.docs[r.kind]}</strong>{r.required(state.hospital.type) && <span className="sr-only">(required)</span>}</div>
              <div className="small muted" style={{ fontWeight: 600 }}>
                {d ? `${d.fileName ?? 'document'}${d.expiresAt ? ' · expires ' + date(d.expiresAt) : ''}` : r.hint}
              </div>
              {d?.status === 'rejected' && d.note && <div className="small" style={{ color: 'var(--bad-fg)', fontWeight: 700 }}>Rejected: {d.note}</div>}
            </div>
            <Chip tone={DOC_TONE[st]}>{st === 'missing' ? S.docs.missing : S.docs[st as 'verified']}</Chip>
            <Button size="sm" variant={d ? 'ghost' : 'dark'} loading={uploading === r.kind} onClick={() => { pending.current = r.kind; input.current?.click(); }}
              aria-label={`${d ? 'Replace' : 'Upload'} ${S.docs[r.kind]}`}>{d ? 'Replace' : 'Upload'}</Button>
          </div>
        );
      })}
      <Actions busy={busy} back={back} onLater={() => swallow(save({}, false))} />
    </form>
  );
}

function DoctorsStep({ save, busy, back }: StepProps) {
  const q = useQuery({ queryKey: ['hospital', 'providers', { all: 1 }], queryFn: () => hospital.providers({ limit: 100 }) });
  const count = q.data?.items.filter((p) => p.status !== 'inactive').length ?? 0;
  const [err, setErr] = useState<string | null>(null);
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!count) { setErr('Add at least one doctor or dietitian.'); return; } swallow(save({ providerIds: q.data?.items.map((p) => p.id) ?? [], done: true }, true)); }}>
      <p className="muted" style={{ margin: 0, fontWeight: 600 }}>Add each doctor or dietitian with their fees, languages and specialities. You set their weekly schedules after this.</p>
      <div className="card flat tight" style={{ background: 'var(--surface-2)' }}>
        <div className="row between"><strong>{q.isPending ? '…' : `${count} added`}</strong><Link className="btn sm primary" to="/hospital/doctors?new=1">+ Add doctor</Link></div>
        {q.data?.items.slice(0, 6).map((p) => <div key={p.id} className="kv small"><span>{p.name}</span><span>{p.qualification}</span></div>)}
      </div>
      {err && <div className="note bad" role="alert">{err}</div>}
      <Actions busy={busy} back={back} onLater={() => swallow(save({}, false))} />
    </form>
  );
}

function LabStep({ state, save, busy, back, draft }: StepProps) {
  const d = draft as Record<string, unknown>;
  const q = useQuery({ queryKey: ['hospital', 'lab-tests', { all: 1 }], queryFn: () => hospital.labTests({ limit: 100 }) });
  const { register, handleSubmit, watch, getValues, formState: { errors } } = useForm({ defaultValues: {
    offersLab: (d.offersLab as boolean) ?? state.hospital.type !== 'clinic', homeCollection: (d.homeCollection as boolean) ?? true, pincodes: (d.pincodes as string) ?? '',
    labSlotMinutes: (d.labSlotMinutes as number) ?? 30, labPerSlot: (d.labPerSlot as number) ?? 3, homePerSlot: (d.homePerSlot as number) ?? 2 } });
  const offers = watch('offersLab'); const home = watch('homeCollection');
  return (
    <form className="stack" noValidate onSubmit={handleSubmit((v) => swallow(save({
      offersLab: v.offersLab, homeCollection: v.offersLab && v.homeCollection, homePincodes: v.offersLab && v.homeCollection ? v.pincodes.split(/[,\s]+/).filter(Boolean) : [],
      labSlotMinutes: Number(v.labSlotMinutes), labPerSlot: Number(v.labPerSlot), homePerSlot: Number(v.homePerSlot),
    }, true)))}>
      <Checkbox label="We offer lab tests" {...register('offersLab')} />
      {offers && (<>
        <div className="grid-3">
          <Field label="Lab slot length (minutes)">{(id) => <Input id={id} type="number" min={10} max={120} {...register('labSlotMinutes', { valueAsNumber: true })} />}</Field>
          <Field label="Patients per lab slot">{(id) => <Input id={id} type="number" min={1} max={50} {...register('labPerSlot', { valueAsNumber: true })} />}</Field>
        </div>
        <Checkbox label="We do home sample collection" {...register('homeCollection')} />
        {home && <div className="grid-2">
          <Field label="Pincodes served for home collection" hint="6-digit pincodes, comma separated" error={errors.pincodes?.message}>{(id, dd) => <Input id={id} aria-describedby={dd} {...register('pincodes', { validate: (x) => x.split(/[,\s]+/).filter(Boolean).every((p) => /^\d{6}$/.test(p)) || 'Each pincode must be 6 digits' })} placeholder="682020, 682024" invalid={!!errors.pincodes} />}</Field>
          <Field label="Home visits per slot">{(id) => <Input id={id} type="number" min={1} max={50} {...register('homePerSlot', { valueAsNumber: true })} />}</Field>
        </div>}
        <div className="card flat tight" style={{ background: 'var(--surface-2)' }}>
          <div className="row between"><strong>{q.isPending ? '…' : `${q.data?.items.length ?? 0} tests listed`}</strong><Link className="btn sm" to="/hospital/lab-tests">Manage lab tests ›</Link></div>
        </div>
      </>)}
      <Actions busy={busy} back={back} onLater={() => swallow(save(getValues(), false))} />
    </form>
  );
}

function Bank({ state, save, busy, back, draft }: StepProps) {
  const d = draft as Record<string, string>;
  const linked = state.hospital.bankLinked;
  const [change, setChange] = useState(!linked);
  // Bank details are sent once to the API (which creates the Razorpay linked account) and are never kept on this device.
  const { register, handleSubmit, getValues, resetField, formState: { errors } } = useForm({ defaultValues: {
    gstin: d.gstin ?? state.hospital.gstin ?? '', pan: d.pan ?? state.hospital.pan ?? '', accountHolder: d.accountHolder ?? '', accountNumber: '', confirm: '', ifsc: d.ifsc ?? '' } });
  return (
    <form className="stack" noValidate onSubmit={handleSubmit((v) => {
      const body: Record<string, unknown> = { gstin: v.gstin.toUpperCase(), pan: v.pan.toUpperCase() };
      if (change) body.bank = { accountHolder: v.accountHolder.trim(), accountNumber: v.accountNumber, ifsc: v.ifsc.toUpperCase() };
      save(body, true).then(() => { resetField('accountNumber'); resetField('confirm'); }).catch(() => {});
    })}>
      <div className="grid-2">
        <Field label="GSTIN" error={errors.gstin?.message}>{(id) => <Input id={id} {...register('gstin', { required: 'GSTIN is required', pattern: { value: /^\d{2}[A-Za-z]{5}\d{4}[A-Za-z][1-9A-Za-z][Zz][0-9A-Za-z]$/, message: 'Enter a valid 15-character GSTIN' } })} invalid={!!errors.gstin} />}</Field>
        <Field label="PAN" error={errors.pan?.message}>{(id) => <Input id={id} {...register('pan', { required: 'PAN is required', pattern: { value: /^[A-Za-z]{5}\d{4}[A-Za-z]$/, message: 'Enter a valid PAN' } })} invalid={!!errors.pan} />}</Field>
      </div>
      <section className="card flat tight" style={{ background: 'var(--surface-2)' }} aria-label="Bank account for payouts">
        <div className="row between" style={{ flexWrap: 'wrap' }}>
          <div className="stack-sm" style={{ gap: 2 }}><strong>Bank account for weekly payouts</strong>
            <span className="small muted strong">{linked ? `Linked${state.hospital.bankName ? ` · ${state.hospital.bankName}` : ''} · account ending ${state.hospital.bankLast4 ?? '••••'}` : 'Sent once to our payment partner to set up payouts. We keep only the last 4 digits.'}</span></div>
          {linked && (change ? <Button size="sm" variant="ghost" onClick={() => setChange(false)}>Keep current account</Button> : <Button size="sm" variant="ghost" onClick={() => setChange(true)}>Change account</Button>)}
        </div>
        {change && (
          <div className="grid-2">
            <Field label="Account holder name" error={errors.accountHolder?.message}>{(id) => <Input id={id} autoComplete="off" {...register('accountHolder', { validate: (x) => !change || x.trim().length >= 2 || 'Account holder name is required' })} invalid={!!errors.accountHolder} />}</Field>
            <Field label="IFSC" error={errors.ifsc?.message}>{(id) => <Input id={id} autoComplete="off" {...register('ifsc', { validate: (x) => !change || /^[A-Za-z]{4}0[A-Za-z0-9]{6}$/.test(x) || 'IFSC looks like HDFC0001234' })} invalid={!!errors.ifsc} />}</Field>
            <Field label="Account number" error={errors.accountNumber?.message}>{(id) => <Input id={id} inputMode="numeric" autoComplete="off" {...register('accountNumber', { validate: (x) => !change || /^\d{9,18}$/.test(x) || 'Account number must be 9–18 digits' })} invalid={!!errors.accountNumber} />}</Field>
            <Field label="Confirm account number" error={errors.confirm?.message}>{(id) => <Input id={id} inputMode="numeric" autoComplete="off" {...register('confirm', { validate: (x, all) => !change || x === all.accountNumber || 'Numbers do not match' })} invalid={!!errors.confirm} />}</Field>
          </div>
        )}
      </section>
      {/* Save for later never includes the account number. */}
      <Actions busy={busy} back={back} onLater={() => { const { accountNumber: _a, confirm: _c, ...v } = getValues(); swallow(save(v, false)); }} />
    </form>
  );
}

function Agreement({ state, save, busy, back, draft }: StepProps) {
  const d = draft as Record<string, unknown>;
  const { register, handleSubmit, getValues, formState: { errors } } = useForm({ defaultValues: { signer: (d.signer as string) ?? '', accepted: false } });
  const missing = state.steps.filter((x) => x.step < 6 && !x.done).map((x) => x.title);
  return (
    <form className="stack" noValidate onSubmit={handleSubmit((v) => { if (!missing.length) swallow(save({ acceptAgreement: true, signatoryName: v.signer }, true)); })}>
      <div className="card flat tight" style={{ background: 'var(--surface-2)' }}>
        <h3>Commercial terms</h3>
        <div className="kv"><span>Commission on consult and test fees</span><span>{pct(state.hospital.commissionBps)}</span></div>
        <div className="kv"><span>GST on commission</span><span>18%</span></div>
        <div className="kv"><span>TDS (s.194-O)</span><span>0.1%</span></div>
        <div className="kv"><span>Payout cycle</span><span>Weekly, Tuesday</span></div>
        <div className="kv"><span>Clinic cancellations</span><span>Patient refunded in full</span></div>
      </div>
      <Field label="Signed by (full name)" error={errors.signer?.message}>{(id) => <Input id={id} {...register('signer', { required: 'Name of the signer is required', minLength: { value: 2, message: 'Name of the signer is required' } })} invalid={!!errors.signer} />}</Field>
      <Checkbox label="I accept the Urban Health partner agreement on behalf of the hospital." {...register('accepted', { required: 'You need to accept the agreement' })} />
      {errors.accepted && <div className="err small" role="alert" style={{ color: 'var(--bad-fg)', fontWeight: 700 }}>{errors.accepted.message}</div>}
      {missing.length > 0 && <div className="note warn">Finish these before sending for review: {missing.join(', ')}.</div>}
      <Actions busy={busy} back={back} onLater={() => swallow(save({ signer: getValues('signer') }, false))} submitLabel="Send for review" />
    </form>
  );
}
