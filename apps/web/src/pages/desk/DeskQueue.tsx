import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { nextStatuses, type BookingStatus } from '@uh/shared';
import { desk, mergeBooking } from '@/api/endpoints';
import { isApiError } from '@/api/http';
import type { Booking, DeskLookup, QueueResponse, Slot } from '@/api/types';
import { SlotPicker, modeLabel, payLabel } from '@/components/bookings';
import { BookingDrawer } from '@/components/BookingDrawer';
import { Button, Chip, ConfirmDialog, Dialog, Empty, ErrorState, Field, Input, Kpi, PageHeader, Segmented, Select, SkeletonRows, StatusChip, errorText, useConfirm } from '@/components/ui';
import { useToast } from '@/components/toast';
import { longDay, minutesSince, money, time, todayYmd, istToUtc } from '@/lib/format';
import { useUrlState } from '@/lib/useUrlState';

/** Write a changed booking straight into every cached queue so the board never shows a stale card. */
function patchQueues(qc: QueryClient, ...changed: Booking[]) {
  qc.setQueriesData<QueueResponse>({ queryKey: ['desk', 'queue'] }, (d) => {
    if (!d) return d;
    const byId = new Map(changed.map((b) => [b.id, b]));
    const bookings = d.bookings.map((b) => { const n = byId.get(b.id); return n ? mergeBooking(b, n) : b; });
    return { ...d, bookings };
  });
}
const waitText = (m: number) => (m < 60 ? `${m} min wait` : `${Math.floor(m / 60)} h ${m % 60} min wait`);
const COLS: { key: string; title: string; match: (s: BookingStatus) => boolean }[] = [
  { key: 'next', title: 'Arriving next', match: (s) => s === 'confirmed' || s === 'pending_payment' },
  { key: 'wait', title: 'Waiting room', match: (s) => s === 'checked_in' || s === 'waiting_room' },
  { key: 'doc', title: 'With doctor', match: (s) => s === 'with_doctor' || s === 'in_call' },
  { key: 'done', title: 'Done and missed', match: (s) => ['completed', 'no_show', 'cancelled_by_patient', 'cancelled_by_clinic', 'rescheduled', 'payment_failed'].includes(s) },
];

export function DeskQueue() {
  const [f, setF] = useUrlState({ date: todayYmd(), doc: '', q: '' });
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['desk', 'queue', f], queryFn: () => desk.queue({ date: f.date, providerId: f.doc || undefined, q: f.q || undefined }), refetchInterval: 15_000, placeholderData: (p) => p });
  const [checkIn, setCheckIn] = useState<Booking | null>(null);
  const [resched, setResched] = useState<Booking | null>(null);
  const [walkIn, setWalkIn] = useState(false);
  const [view, setView] = useState<Booking | null>(null);
  const noShow = useConfirm<Booking>();
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['desk'] }), qc.invalidateQueries({ queryKey: ['slots'] })]);
  const act = useMutation({
    mutationFn: ({ b, kind }: { b: Booking; kind: 'no_show' | 'send' }) => (kind === 'no_show' ? desk.noShow(b.id) : desk.sendIn(b.id)),
    onSuccess: (b, v) => { patchQueues(qc, b); noShow.close(); toast.ok(v.kind === 'no_show' ? `${b.patient.name} marked as missed` : `${b.patient.name} sent to ${b.providerName}`); void refresh(); },
    onError: (e) => toast.error(errorText(e)),
  });

  const list = q.data?.bookings ?? [];
  const count = (m: (s: BookingStatus) => boolean) => list.filter((b) => m(b.status)).length;
  const isToday = f.date === todayYmd();

  return (
    <div className="stack-lg">
      <PageHeader title={isToday ? 'Today at the clinic' : 'Clinic day'} sub={longDay(istToUtc(f.date, '12:00'))}
        actions={<>
          <Field label="Find a patient" srLabel>{(id) => <Input id={id} type="search" placeholder="Find patient by name, phone or ID" defaultValue={f.q} onChange={(e) => setF({ q: e.target.value })} style={{ width: 280, background: '#fff', boxShadow: 'none' }} />}</Field>
          <Field label="Date" srLabel>{(id) => <Input id={id} type="date" value={f.date} onChange={(e) => setF({ date: e.target.value || todayYmd() })} style={{ width: 160, background: '#fff', boxShadow: 'none' }} />}</Field>
          <Button variant="primary" onClick={() => setWalkIn(true)}>+ Add walk-in</Button>
        </>} />
      <div className="grid-4">
        <Kpi label="Booked today" value={list.filter((b) => !['cancelled_by_patient', 'cancelled_by_clinic', 'rescheduled', 'payment_failed'].includes(b.status)).length} />
        <Kpi label="Waiting now" value={count(COLS[1]!.match)} tone="blue" />
        <Kpi label="With a doctor" value={count(COLS[2]!.match)} tone="green" />
        <Kpi label="Done" value={count((s) => s === 'completed')} />
      </div>
      {q.data && q.data.providers.length > 1 && (
        <div className="row-wrap" role="group" aria-label="Filter by doctor">
          <Button size="sm" variant={!f.doc ? 'dark' : 'ghost'} aria-pressed={!f.doc} onClick={() => setF({ doc: '' })}>All doctors</Button>
          {q.data.providers.map((p) => <Button key={p.id} size="sm" variant={f.doc === p.id ? 'dark' : 'ghost'} aria-pressed={f.doc === p.id} onClick={() => setF({ doc: p.id })}>{p.name}</Button>)}
        </div>
      )}
      {q.isPending ? <SkeletonRows rows={5} h={80} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !list.length ? (
        <div className="card"><Empty title={f.q ? 'No patient matches' : 'No bookings for this day'} icon="📋" action={<Button variant="primary" onClick={() => setWalkIn(true)}>+ Add walk-in</Button>} /></div>
      ) : (
        <div className="board c4">
          {COLS.map((c) => {
            const items = list.filter((b) => c.match(b.status));
            return (
              <section key={c.key} className="queue-col" aria-label={c.title}>
                <div className="row between"><h2 className="eyebrow">{c.title}</h2><span className="chip">{items.length}</span></div>
                {!items.length && <div className="small muted strong">No one here</div>}
                {items.map((b) => {
                  const nx = nextStatuses(b.type, b.mode, b.status, 'front_desk');
                  return (
                    <article key={b.id} className="queue-card" aria-label={`${b.patient.name}, ${time(b.startsAt)}`}>
                      <div className="top">
                        <button className="list-btn" style={{ padding: 0 }} onClick={() => setView(b)}><span className="row" style={{ gap: 8 }}>{b.tokenNo && <span className="token" aria-label={`Token ${b.tokenNo}`}>{b.tokenNo}</span>}{b.patient.name}</span></button>
                        <span className="num">{c.key === 'wait' && b.checkedInAt ? waitText(minutesSince(b.checkedInAt)) : time(b.startsAt)}</span>
                      </div>
                      <div className="small muted strong">{b.providerName} · {modeLabel(b).toLowerCase()} · {payLabel(b).toLowerCase()}</div>
                      {c.key === 'done' && <div><StatusChip status={b.status} /></div>}
                      {c.key !== 'done' && (
                        <div className="row-wrap" style={{ gap: 6 }}>
                          {nx.includes('checked_in') && <Button size="sm" variant="dark" onClick={() => setCheckIn(b)}>Check in</Button>}
                          {nx.includes('with_doctor') && <Button size="sm" variant="dark" onClick={() => act.mutate({ b, kind: 'send' })}>Send to doctor</Button>}
                          {nx.includes('rescheduled') && <Button size="sm" variant="ghost" onClick={() => setResched(b)}>Reschedule</Button>}
                          {nx.includes('no_show') && <Button size="sm" variant="ghost" onClick={() => noShow.ask(b)}>No-show</Button>}
                          {b.status === 'pending_payment' && <span className="small muted">Waiting for online payment</span>}
                        </div>
                      )}
                    </article>
                  );
                })}
              </section>
            );
          })}
        </div>
      )}
      {checkIn && <CheckInDialog booking={checkIn} onClose={() => setCheckIn(null)} onDone={refresh} />}
      {resched && <RescheduleDialog booking={resched} onClose={() => setResched(null)} onDone={refresh} />}
      {walkIn && q.data && <WalkInDialog providers={q.data.providers.filter((p) => p.kind === 'doctor')} onClose={() => setWalkIn(false)} onDone={refresh} />}
      <BookingDrawer booking={view} onClose={() => setView(null)} />
      <ConfirmDialog open={noShow.open} onOpenChange={noShow.setOpen} danger title={`Mark ${noShow.target?.patient.name ?? ''} as missed?`} confirmLabel="Mark no-show" loading={act.isPending}
        description="No refund is given for a no-show. The patient is told on WhatsApp. This cannot be undone." onConfirm={() => noShow.target && act.mutate({ b: noShow.target, kind: 'no_show' })} />
    </div>
  );
}

export function CheckInDialog({ booking, onClose, onDone }: { booking: Booking; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const collect = booking.payMode === 'at_clinic' && !booking.paid && booking.totalPaise > 0;
  const [received, setReceived] = useState(false);
  const [method, setMethod] = useState<'cash' | 'upi' | 'card'>('cash');
  const m = useMutation({
    mutationFn: () => desk.checkIn(booking.id, collect, method),
    onSuccess: (b) => { patchQueues(qc, b); toast.ok(`${b.patient.name} checked in · token ${b.tokenNo ?? '—'}`); onDone(); onClose(); },
    onError: (e) => toast.error(errorText(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Check in ${booking.patient.name}`} description={`${booking.providerName} · ${time(booking.startsAt)} · ${booking.code}`}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={m.isPending} disabled={collect && !received} onClick={() => m.mutate()}>{collect ? `Collected ${money(booking.totalPaise)} · check in` : 'Check in'}</Button></>}>
      {collect ? (
        <div className="stack">
          <div className="card flat tight" style={{ background: 'var(--surface-2)' }}>
            <div className="kv"><span>Consultation fee</span><span className="num">{money(booking.feePaise)}</span></div>
            <div className="kv"><span>To collect at desk</span><span className="num">{money(booking.totalPaise)}</span></div>
          </div>
          <div className="stack-sm"><span className="label">Paid by</span>
            <Segmented label="Payment method" value={method} onChange={setMethod} options={[{ value: 'cash', label: 'Cash' }, { value: 'upi', label: 'UPI' }, { value: 'card', label: 'Card' }]} /></div>
          <label className="check"><input type="checkbox" checked={received} onChange={(e) => setReceived(e.target.checked)} />I have received {money(booking.totalPaise)}</label>
        </div>
      ) : <div className="note info">{booking.totalPaise === 0 ? 'Free follow-up visit. Nothing to collect.' : 'Already paid in the app. Nothing to collect.'}</div>}
    </Dialog>
  );
}

function RescheduleDialog({ booking, onClose, onDone }: { booking: Booking; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [slot, setSlot] = useState<Slot | null>(null);
  const m = useMutation({
    mutationFn: () => desk.reschedule(booking.id, slot!.startsAt),
    onSuccess: (nb) => { patchQueues(qc, { ...booking, status: 'rescheduled' }); toast.ok(`Moved to ${time(nb.startsAt)}. Patient told on WhatsApp.`); onDone(); onClose(); },
    onError: (e) => { toast.error(errorText(e)); if (isApiError(e) && (e.code === 'slot_taken' || e.code === 'slot_full')) { setSlot(null); void qc.invalidateQueries({ queryKey: ['slots'] }); } },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} wide title={`Reschedule ${booking.patient.name}`} description={`Now ${time(booking.startsAt)} with ${booking.providerName}. Payment moves to the new booking.`}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!slot} loading={m.isPending} onClick={() => m.mutate()}>{slot ? `Move to ${time(slot.startsAt)}` : 'Pick a slot'}</Button></>}>
      <SlotPicker providerId={booking.providerId!} mode={booking.mode === 'video' ? 'video' : 'clinic'} value={slot?.startsAt ?? null} onChange={setSlot} />
    </Dialog>
  );
}

type Who = { kind: 'patient'; id: string; name: string } | { kind: 'new' };

function WalkInDialog({ providers, onClose, onDone }: { providers: { id: string; name: string; specialty: string }[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [phone, setPhone] = useState('');
  const [lookup, setLookup] = useState<DeskLookup | null>(null);
  const [who, setWho] = useState<Who>({ kind: 'new' });
  const [askAccess, setAskAccess] = useState<string | null>(null); // reason text when the consent step is open
  const [name, setName] = useState(''); const [gender, setGender] = useState('female');
  const [providerId, setProviderId] = useState(providers[0]?.id ?? '');
  const [slot, setSlot] = useState<Slot | null>(null);
  const [extra, setExtra] = useState(false);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<Record<string, string>>({});
  const digits = phone.replace(/\D/g, '');
  const validPhone = digits.length === 10 || (digits.length >= 11 && digits.length <= 15);
  const applyLookup = (r: DeskLookup) => {
    setLookup(r);
    setWho(r.patients[0] ? { kind: 'patient', id: r.patients[0].id, name: r.patients[0].name } : { kind: 'new' });
    setAskAccess(null);
  };
  const find = useMutation({
    mutationFn: () => desk.findPatients(phone),
    onSuccess: applyLookup,
    onError: (e) => setErr({ phone: errorText(e) }),
  });
  const create = useMutation({
    mutationFn: () => desk.walkIn({ phone, name: who.kind === 'patient' ? who.name : name.trim(), patientId: who.kind === 'patient' ? who.id : undefined, gender: who.kind === 'new' ? gender : undefined, providerId, ...(extra ? { extraToken: true } : { startsAt: slot!.startsAt }), notes: reason || undefined }),
    onSuccess: ({ booking: b, customerCreated }) => { toast.ok(`${b.patient.name} booked · ${extra ? 'extra ' : ''}token ${b.tokenNo}${extra ? '' : ` at ${time(b.startsAt)}`}${b.totalPaise === 0 ? ' · free follow-up' : ''}${customerCreated ? ' · new account created' : ''}`); onDone(); onClose(); },
    onError: (e) => {
      if (isApiError(e) && e.code === 'consent_required') { setAskAccess('To book someone who is not on the list, the account holder has to share their family list with your hospital first.'); return; }
      if (isApiError(e) && (e.code === 'slot_taken' || e.code === 'slot_full')) { setSlot(null); void qc.invalidateQueries({ queryKey: ['slots'] }); }
      const fld = isApiError(e) ? e.field : undefined;
      if (fld) setErr({ [fld]: errorText(e) }); else toast.error(errorText(e));
    },
  });
  const existing = !!lookup?.exists;
  const needsConsent = existing && !lookup!.consent && who.kind === 'new';
  const submit = () => {
    const e: Record<string, string> = {};
    if (!validPhone) e.phone = 'Enter a 10-digit phone number';
    else if (!lookup) e.phone = 'Look up the number first';
    if (who.kind === 'new' && name.trim().length < 2) e.name = 'Patient name is required';
    if (!slot && !extra) e.startsAt = 'Pick a slot, or add an extra token if today is full';
    setErr(e);
    if (Object.keys(e).length) return;
    if (needsConsent) { setAskAccess('This number already has an Urban Health account. Adding a new person to it needs the account holder\u2019s permission.'); return; }
    create.mutate();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} wide title="Add a walk-in" description="Look up the patient's mobile number. New numbers get an Urban Health account so the prescription reaches their app."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={create.isPending} onClick={submit} disabled={!!askAccess}>Book and give token</Button></>}>
      <div className="stack">
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <div className="grow"><Field label="Phone number" hint="Patient's mobile, 10 digits" error={err.phone}>{(id) => <Input id={id} inputMode="tel" value={phone} onChange={(e) => { setPhone(e.target.value); setLookup(null); setAskAccess(null); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (validPhone) find.mutate(); } }} placeholder="98xxx xxxxx" invalid={!!err.phone} />}</Field></div>
          <Button variant="dark" onClick={() => { setErr({}); find.mutate(); }} disabled={!validPhone} loading={find.isPending}>Look up</Button>
        </div>

        {lookup && !lookup.exists && <div className="note info" role="status">New customer. We'll create an Urban Health account for this number when you book.</div>}

        {lookup?.exists && (
          <section className="card flat tight" style={{ background: 'var(--surface-2)' }} aria-label="Account found">
            <div className="row between" style={{ flexWrap: 'wrap' }}>
              <div className="stack-sm" style={{ gap: 2 }}>
                <span className="eyebrow">Urban Health account</span>
                <strong>{lookup.customerName ?? lookup.maskedName}</strong>
              </div>
              {lookup.consent ? <Chip tone="ok">Family list shared</Chip> : <Chip tone="neutral">Family list private</Chip>}
            </div>
            {!lookup.consent && (
              <div className="small muted strong">
                {lookup.patients.length ? 'You can see family members who have visited your hospital before.' : 'No one on this account has visited your hospital yet.'}
                {lookup.hiddenFamilyMembers > 0 && (lookup.patients.length
                  ? ` ${lookup.hiddenFamilyMembers} other ${lookup.hiddenFamilyMembers === 1 ? 'person is' : 'people are'} private.`
                  : ` ${lookup.hiddenFamilyMembers} ${lookup.hiddenFamilyMembers === 1 ? 'person' : 'people'} on this account ${lookup.hiddenFamilyMembers === 1 ? 'is' : 'are'} private.`)}
              </div>
            )}
            {!askAccess && (
              <fieldset className="stack-sm" style={{ border: 0, padding: 0, margin: 0 }}>
                <legend className="label" style={{ marginBottom: 4 }}>Who is visiting?</legend>
                {lookup.patients.map((p) => (
                  <label key={p.id} className="check"><input type="radio" name="pt" checked={who.kind === 'patient' && who.id === p.id} onChange={() => setWho({ kind: 'patient', id: p.id, name: p.name })} />
                    {p.name}{p.age != null ? `, ${p.age}` : ''} <span className="muted small">({p.relation ?? 'self'}{p.visitsHere ? ` · ${p.visitsHere} visit${p.visitsHere > 1 ? 's' : ''} here` : ''})</span></label>
                ))}
                <label className="check"><input type="radio" name="pt" checked={who.kind === 'new'} onChange={() => setWho({ kind: 'new' })} />
                  {lookup.patients.length ? 'Someone else on this account' : 'A person on this account'}{!lookup.consent && <span className="muted small"> (needs the account holder’s permission)</span>}</label>
              </fieldset>
            )}
            {!lookup.consent && !askAccess && <Button size="sm" variant="dark" style={{ alignSelf: 'flex-start' }} onClick={() => setAskAccess('See every family member on this account and add new ones.')}>Ask customer for access</Button>}
            {askAccess && <ConsentStep phone={phone} why={askAccess} onCancel={() => setAskAccess(null)} onGranted={(r) => { applyLookup(r); if (who.kind === 'new') setWho({ kind: 'new' }); toast.ok('Access granted. Full family list shown.'); }} />}
          </section>
        )}

        {lookup && !askAccess && who.kind === 'new' && (
          <div className="grid-2">
            <Field label="Patient name" error={err.name}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} invalid={!!err.name} />}</Field>
            <Field label="Gender">{(id) => <Select id={id} value={gender} onChange={(e) => setGender(e.target.value)}><option value="female">Female</option><option value="male">Male</option><option value="other">Other</option></Select>}</Field>
          </div>
        )}
        <div className="grid-2">
          <Field label="Doctor">{(id) => <Select id={id} value={providerId} onChange={(e) => { setProviderId(e.target.value); setSlot(null); setExtra(false); }}>{providers.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.specialty}</option>)}</Select>}</Field>
          <Field label="Reason for visit (optional)">{(id) => <Input id={id} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        </div>
        <div className="stack-sm"><span className="label">Slot</span>
          {extra ? (
            <div className="note info row between" role="status" style={{ flexWrap: 'wrap' }}>
              <span><strong>Extra token today.</strong> The patient is seen after today's booked patients; the token number is given when you book.</span>
              <Button size="sm" variant="ghost" onClick={() => setExtra(false)}>Pick a slot instead</Button>
            </div>
          ) : (
            <SlotPicker providerId={providerId} mode="clinic" value={slot?.startsAt ?? null} onChange={(x) => { setSlot(x); setExtra(false); }}
              emptyAction={(day) => (day === todayYmd() ? (
                <div className="stack-sm" style={{ alignItems: 'center' }}>
                  <span className="small">This doctor is fully booked today.</span>
                  <Button variant="dark" onClick={() => { setExtra(true); setSlot(null); setErr((x) => ({ ...x, startsAt: '' })); }}>Add as extra token today</Button>
                </div>
              ) : null)} />
          )}
          {err.startsAt && <div className="small" role="alert" style={{ color: 'var(--bad-fg)', fontWeight: 700 }}>{err.startsAt}</div>}</div>
        <div className="note">Walk-ins pay at the desk on check-in. A visit to the same doctor within their free follow-up window is free.</div>
      </div>
    </Dialog>
  );
}

/** Ask the account holder for a 6-digit code that shares their family list with this hospital (12 months). */
function ConsentStep({ phone, why, onCancel, onGranted }: { phone: string; why: string; onCancel: () => void; onGranted: (r: DeskLookup) => void }) {
  const [channel, setChannel] = useState<'whatsapp' | 'email'>('whatsapp');
  const [challenge, setChallenge] = useState<{ id: string; to: string; channel: string } | null>(null);
  const [code, setCode] = useState('');
  const [left, setLeft] = useState(0);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (left <= 0) return; const t = setTimeout(() => setLeft((x) => x - 1), 1000); return () => clearTimeout(t); }, [left]);
  const send = useMutation({
    mutationFn: (ch: 'whatsapp' | 'email') => desk.requestConsent(phone, ch),
    onSuccess: (r) => { setChallenge({ id: r.challengeId, to: r.deliveredTo, channel: r.channel }); setLeft(r.resendAfterSec); setCode(''); setError(null); },
    onError: (e) => {
      if (isApiError(e) && e.code === 'resend_too_soon') setLeft((e.details as { retryAfterSec?: number })?.retryAfterSec ?? 30);
      setError(errorText(e));
    },
  });
  const verify = useMutation({
    mutationFn: () => desk.verifyConsent(challenge!.id, code),
    onSuccess: onGranted,
    onError: (e) => {
      if (isApiError(e) && ['too_many_attempts', 'otp_expired', 'invalid_challenge'].includes(e.code)) { setChallenge(null); setLeft(0); }
      setError(errorText(e)); setCode('');
    },
  });
  return (
    <div className="stack" role="group" aria-label="Ask customer for access" style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
      <div className="stack-sm">
        <strong>Ask the customer for access</strong>
        <div className="small muted strong">{why} Urban Health keeps each family’s list private. We send the account holder a 6-digit code; when they read it out to you, your hospital can see and add family members for 12 months. They can see this in their app.</div>
      </div>
      {!challenge ? (
        <div className="row-wrap">
          <Segmented label="Send code by" value={channel} onChange={setChannel} options={[{ value: 'whatsapp', label: 'WhatsApp' }, { value: 'email', label: 'Email on file' }]} />
          <Button variant="dark" loading={send.isPending} disabled={left > 0} onClick={() => send.mutate(channel)}>{left > 0 ? `Send again in ${left}s` : 'Send code to customer'}</Button>
          <Button variant="link" onClick={onCancel}>Not now</Button>
        </div>
      ) : (
        <form className="stack-sm" onSubmit={(e) => { e.preventDefault(); if (/^\d{6}$/.test(code)) verify.mutate(); else setError('Enter the 6-digit code.'); }}>
          <div className="note info">Code sent to {challenge.to} on {challenge.channel === 'whatsapp' ? 'WhatsApp' : 'email'}. It is valid for 5 minutes.</div>
          <div className="row" style={{ alignItems: 'flex-end' }}>
            <div style={{ width: 200 }}><Field label="Code from the customer" error={error ?? undefined}>{(id) => <Input id={id} className="otp-input" style={{ height: 48, fontSize: 20 }} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} invalid={!!error} />}</Field></div>
            <Button type="submit" variant="primary" loading={verify.isPending}>Verify</Button>
          </div>
          <div className="row-wrap">
            <Button variant="link" disabled={left > 0 || send.isPending} onClick={() => send.mutate(challenge.channel as 'whatsapp' | 'email')}>{left > 0 ? `Resend in ${left}s` : 'Resend code'}</Button>
            {challenge.channel === 'whatsapp' && <Button variant="link" disabled={left > 0 || send.isPending} onClick={() => send.mutate('email')}>Send by email instead</Button>}
            <Button variant="link" onClick={onCancel}>Cancel</Button>
          </div>
        </form>
      )}
      {!challenge && error && <div className="small" role="alert" style={{ color: 'var(--bad-fg)', fontWeight: 700 }}>{error}</div>}
    </div>
  );
}
