import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { nextStatuses, type BookingStatus } from '@uh/shared';
import { desk } from '@/api/endpoints';
import { isApiError } from '@/api/http';
import type { Booking, PatientBrief, QueueResponse, Slot } from '@/api/types';
import { SlotPicker, modeLabel, payLabel } from '@/components/bookings';
import { BookingDrawer } from '@/components/BookingDrawer';
import { Button, ConfirmDialog, Dialog, Empty, ErrorState, Field, Input, Kpi, PageHeader, Segmented, Select, SkeletonRows, StatusChip, errorText, useConfirm } from '@/components/ui';
import { useToast } from '@/components/toast';
import { longDay, minutesSince, money, time, todayYmd, istToUtc } from '@/lib/format';
import { useUrlState } from '@/lib/useUrlState';

/** Write a changed booking straight into every cached queue so the board never shows a stale card. */
function patchQueues(qc: QueryClient, ...changed: Booking[]) {
  qc.setQueriesData<QueueResponse>({ queryKey: ['desk', 'queue'] }, (d) => {
    if (!d) return d;
    const byId = new Map(changed.map((b) => [b.id, b]));
    const bookings = d.bookings.map((b) => byId.get(b.id) ?? b);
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
      {walkIn && q.data && <WalkInDialog providers={q.data.providers} onClose={() => setWalkIn(false)} onDone={refresh} />}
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
  const [method, setMethod] = useState<'cash' | 'upi' | 'card'>('cash');
  const [received, setReceived] = useState(false);
  const m = useMutation({
    mutationFn: () => desk.checkIn(booking.id, collect ? { amountPaise: booking.totalPaise, method } : undefined),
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
    onSuccess: (r) => { patchQueues(qc, r.old); toast.ok(`Moved to ${time(r.booking.startsAt)}. Patient told on WhatsApp.`); onDone(); onClose(); },
    onError: (e) => { toast.error(errorText(e)); if (isApiError(e) && e.code === 'slot_taken') { setSlot(null); void qc.invalidateQueries({ queryKey: ['slots'] }); } },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} wide title={`Reschedule ${booking.patient.name}`} description={`Now ${time(booking.startsAt)} with ${booking.providerName}. Payment moves to the new booking.`}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!slot} loading={m.isPending} onClick={() => m.mutate()}>{slot ? `Move to ${time(slot.startsAt)}` : 'Pick a slot'}</Button></>}>
      <SlotPicker providerId={booking.providerId!} mode={booking.mode === 'video' ? 'video' : 'clinic'} value={slot?.startsAt ?? null} onChange={setSlot} />
    </Dialog>
  );
}

function WalkInDialog({ providers, onClose, onDone }: { providers: { id: string; name: string; specialty: string }[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [phone, setPhone] = useState('');
  const [found, setFound] = useState<PatientBrief[] | null>(null);
  const [patientId, setPatientId] = useState<string>('new');
  const [name, setName] = useState(''); const [age, setAge] = useState(''); const [gender, setGender] = useState('female');
  const [providerId, setProviderId] = useState(providers[0]?.id ?? '');
  const [slot, setSlot] = useState<Slot | null>(null);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<Record<string, string>>({});
  const digits = phone.replace(/\D/g, '').slice(-10);
  const lookup = useMutation({
    mutationFn: () => desk.findPatients(digits),
    onSuccess: (r) => { setFound(r); setPatientId(r[0]?.id ?? 'new'); },
    onError: (e) => { if (isApiError(e) && e.status === 404) { setFound([]); setPatientId('new'); } else setErr({ phone: errorText(e) }); },
  });
  const create = useMutation({
    mutationFn: () => desk.walkIn({ phone: digits, patientId: patientId === 'new' ? undefined : patientId, name: patientId === 'new' ? name : undefined, age: age ? Number(age) : undefined, gender, providerId, startsAt: slot!.startsAt, reason: reason || undefined }),
    onSuccess: (b) => { toast.ok(`${b.patient.name} booked · token ${b.tokenNo} at ${time(b.startsAt)}${b.totalPaise === 0 ? ' · free follow-up' : ''}`); onDone(); onClose(); },
    onError: (e) => {
      const fld = isApiError(e) ? e.field : undefined;
      if (isApiError(e) && e.code === 'slot_taken') { setSlot(null); void qc.invalidateQueries({ queryKey: ['slots'] }); }
      if (fld) setErr({ [fld]: errorText(e) }); else toast.error(errorText(e));
    },
  });
  const submit = () => {
    const e: Record<string, string> = {};
    if (digits.length !== 10) e.phone = 'Enter a 10-digit mobile number';
    if (found === null) e.phone = e.phone ?? 'Look up the number first';
    if (patientId === 'new' && name.trim().length < 2) e.name = 'Patient name is required';
    if (!slot) e.startsAt = 'Pick a slot';
    setErr(e);
    if (!Object.keys(e).length) create.mutate();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} wide title="Add a walk-in" description="Look up the phone number. If they are new, we create their Urban Health account so the prescription reaches their app."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={create.isPending} onClick={submit}>Book and give token</Button></>}>
      <div className="stack">
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <div className="grow"><Field label="Mobile number" error={err.phone}>{(id) => <Input id={id} inputMode="tel" value={phone} onChange={(e) => { setPhone(e.target.value); setFound(null); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (digits.length === 10) lookup.mutate(); } }} placeholder="98xxx xxxxx" invalid={!!err.phone} />}</Field></div>
          <Button variant="dark" onClick={() => lookup.mutate()} disabled={digits.length !== 10} loading={lookup.isPending}>Look up</Button>
        </div>
        {found !== null && (
          <fieldset className="stack-sm" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="label">{found.length ? 'Who is visiting?' : 'New customer'}</legend>
            {found.map((p) => (
              <label key={p.id} className="check"><input type="radio" name="pt" checked={patientId === p.id} onChange={() => setPatientId(p.id)} />{p.name}{p.age ? `, ${p.age}` : ''} <span className="muted small">({p.relation ?? 'self'})</span></label>
            ))}
            {found.length > 0 && <label className="check"><input type="radio" name="pt" checked={patientId === 'new'} onChange={() => setPatientId('new')} />Someone else on this number</label>}
            {patientId === 'new' && (
              <div className="grid-3">
                <Field label="Patient name" error={err.name}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} invalid={!!err.name} />}</Field>
                <Field label="Age">{(id) => <Input id={id} type="number" min={0} max={120} value={age} onChange={(e) => setAge(e.target.value)} />}</Field>
                <Field label="Gender">{(id) => <Select id={id} value={gender} onChange={(e) => setGender(e.target.value)}><option value="female">Female</option><option value="male">Male</option><option value="other">Other</option></Select>}</Field>
              </div>
            )}
          </fieldset>
        )}
        <div className="grid-2">
          <Field label="Doctor">{(id) => <Select id={id} value={providerId} onChange={(e) => { setProviderId(e.target.value); setSlot(null); }}>{providers.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.specialty}</option>)}</Select>}</Field>
          <Field label="Reason for visit (optional)">{(id) => <Input id={id} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        </div>
        <div className="stack-sm"><span className="label">Slot</span><SlotPicker providerId={providerId} mode="clinic" value={slot?.startsAt ?? null} onChange={setSlot} />{err.startsAt && <div className="small" role="alert" style={{ color: 'var(--bad-fg)', fontWeight: 700 }}>{err.startsAt}</div>}</div>
        <div className="note">Walk-ins pay at the desk on check-in. A visit to the same doctor within their free follow-up window is free.</div>
      </div>
    </Dialog>
  );
}
