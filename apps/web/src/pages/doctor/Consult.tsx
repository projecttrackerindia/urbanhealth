import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { nextStatuses } from '@uh/shared';
import { catalog, doctor, mergeBooking } from '@/api/endpoints';
import { isApiError } from '@/api/http';
import type { Booking } from '@/api/types';
import { useAuth } from '@/auth';
import { modeLabel } from '@/components/bookings';
import { Button, Card, Chip, ConfirmDialog, Empty, ErrorState, Field, Input, PageHeader, PageSkeleton, Select, SkeletonRows, StatusChip, Textarea, errorText, useConfirm } from '@/components/ui';
import { useToast } from '@/components/toast';
import { date, time12, todayYmd } from '@/lib/format';
import { createVideoAdapter, type VideoState } from '@/lib/video';

export function Consult() {
  const { id = '' } = useParams();
  const [sp] = useSearchParams();
  const day = sp.get('date') || todayYmd();
  const { role } = useAuth();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  // The queue endpoint is the doctor's source of truth; find the booking in today's list or by date.
  const q = useQuery({ queryKey: ['doctor', 'booking', id], queryFn: async () => {
    const list = await doctor.queue(day);
    const b = list.find((x) => x.id === id);
    if (b) return b;
    throw new Error('This booking is not in your queue for this day.');
  } });
  const [saved, setSaved] = useState(false);
  const hist = useQuery({ queryKey: ['doctor', 'history', q.data?.patient.id], queryFn: () => doctor.history(q.data!.patient.id), enabled: !!q.data, retry: false });
  const complete = useConfirm<Booking>();
  const move = useMutation({
    mutationFn: ({ b, to }: { b: Booking; to: 'start' | 'complete' }) => (to === 'start' ? doctor.start(b.id) : doctor.complete(b.id)),
    onSuccess: (b, v) => {
      qc.setQueryData<Booking>(['doctor', 'booking', id], (old) => (old ? mergeBooking(old, b) : b)); void qc.invalidateQueries({ queryKey: ['doctor', 'queue'] });
      complete.close();
      if (v.to === 'complete') { toast.ok('Consult completed'); nav('/doctor'); } else toast.ok('Consult started');
    },
    onError: (e) => toast.error(errorText(e)),
  });
  if (q.isPending) return <PageSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const b = q.data;
  const r = role === 'dietitian' ? 'dietitian' : 'doctor';
  const nx = nextStatuses(b.type, b.mode, b.status, r);
  const canStart = nx.includes('with_doctor') || nx.includes('in_call');
  const canComplete = nx.includes('completed');
  const writing = ['with_doctor', 'in_call', 'completed'].includes(b.status);
  // Earlier visits come from the patient's history with this doctor (shared only with consent).
  const prior = hist.data?.items.filter((i) => i.kind === 'visit' && i.id !== b.id).length;
  const visitLabel = hist.isPending ? '…'
    : prior != null ? (prior === 0 ? (b.followUpOfId ? 'Follow-up' : 'First visit with you') : `Returning · ${prior} earlier visit${prior === 1 ? '' : 's'}`)
    : b.followUpOfId ? 'Follow-up visit' : 'History not shared';

  return (
    <div className="stack-lg">
      <PageHeader crumbs={<><Link to="/doctor">Today's queue</Link> › {b.code}</>}
        title={<span className="row" style={{ gap: 10, flexWrap: 'wrap' }}>{b.patient.name}{b.patient.age ? `, ${b.patient.age}` : ''} <StatusChip status={b.status} /></span>}
        sub={`${time12(b.startsAt)} · ${modeLabel(b)}${b.tokenNo ? ` · token ${b.tokenNo}` : ''}`}
        actions={<>
          {canStart && <Button variant="primary" size="lg" loading={move.isPending} onClick={() => move.mutate({ b, to: 'start' })}>{b.mode === 'video' ? 'Join call' : 'Start consult'}</Button>}
          {canComplete && <Button variant="success" size="lg" onClick={() => complete.ask(b)}>Complete consult</Button>}
        </>} />
      {!canStart && !writing && <div className="note warn">{b.status === 'confirmed' && b.mode === 'clinic' ? 'The patient has not checked in at the front desk yet.' : 'This booking cannot be started now.'}</div>}
      <div className="split">
        <div className="stack">
          {b.mode === 'video' && ['in_call', 'waiting_room', 'confirmed'].includes(b.status) && <VideoPanel booking={b} />}
          {writing ? (r === 'doctor' ? <PrescriptionWriter booking={b} onSaved={() => setSaved(true)} /> : <DietPlanWriter booking={b} onSaved={() => setSaved(true)} />)
            : <Card title={r === 'doctor' ? 'Prescription' : 'Diet plan'}><div className="muted strong">Start the consult to write {r === 'doctor' ? 'a prescription' : 'a diet plan'}.</div></Card>}
        </div>
        <div className="stack">
          <Card title="Patient brief">
            <div className="kv"><span>Reason</span><span>{b.reason ?? '—'}</span></div>
            <div className="kv"><span>Gender</span><span>{b.patient.gender ?? '—'}</span></div>
            <div className="kv"><span>Visit</span><span>{visitLabel}</span></div>
            {b.followUpOfId && <Chip tone="info">Free follow-up</Chip>}
          </Card>
          <History booking={b} />
        </div>
      </div>
      <ConfirmDialog open={complete.open} onOpenChange={complete.setOpen} title="Complete this consult?" confirmLabel="Complete" loading={move.isPending}
        description={saved ? 'The patient gets the document in their app right away.' : `You have not saved ${r === 'doctor' ? 'a prescription' : 'a diet plan'} for this visit. Complete anyway?`}
        onConfirm={() => complete.target && move.mutate({ b: complete.target, to: 'complete' })} />
    </div>
  );
}

function History({ booking }: { booking: Booking }) {
  const q = useQuery({ queryKey: ['doctor', 'history', booking.patient.id], queryFn: () => doctor.history(booking.patient.id), retry: false });
  const noConsent = q.isError && isApiError(q.error) && (q.error.code === 'no_share_grant' || q.error.status === 403);
  return (
    <Card title="History">
      {q.isPending ? <SkeletonRows rows={3} h={44} /> : noConsent ? (
        <div className="note">The patient has not shared their records with you. They can turn sharing on in the app; you only see history while consent is on.</div>
      ) : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !q.data.items.length ? <Empty title="No past records" icon="📁" /> : (
        <ul className="stack-sm" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {q.data.items.map((h) => (
            <li key={h.id} className="queue-card">
              <div className="top"><span>{h.title}</span><span className="small muted nowrap">{date(h.date)}</span></div>
              {h.summary && <div className="small muted strong">{h.summary}</div>}
              {!!h.flagged && <Chip tone="warn">{h.flagged} flagged</Chip>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function VideoPanel({ booking }: { booking: Booking }) {
  const [state, setState] = useState<VideoState>('idle');
  const [mic, setMic] = useState(true); const [cam, setCam] = useState(true);
  const adapter = useRef(createVideoAdapter());
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => () => { void adapter.current.leave(); }, []);
  const join = async () => {
    setState('joining');
    try { const t = await doctor.videoToken(booking.id); await adapter.current.join(t.roomId, t.token, stage.current); setState('connected'); }
    catch { setState('error'); }
  };
  return (
    <Card title="Video room" action={<Chip tone={state === 'connected' ? 'ok' : state === 'error' ? 'bad' : 'neutral'} dot>{state === 'connected' ? 'Connected' : state === 'joining' ? 'Joining…' : state === 'error' ? 'Could not join' : state === 'ended' ? 'Ended' : booking.status === 'waiting_room' ? 'Patient waiting' : 'Not joined'}</Chip>}>
      <div className="video-stage" ref={stage} aria-label="Video">
        <div className="stack-sm" style={{ alignItems: 'center', textAlign: 'center' }}>
          <span className="avatar" style={{ width: 64, height: 64, fontSize: 22 }}>{booking.patient.name.split(' ').map((w) => w[0]).join('').slice(0, 2)}</span>
          <strong>{booking.patient.name}</strong>
          <span className="small" style={{ color: 'var(--on-dark-muted)' }}>{state === 'connected' ? 'Video adapter stub: media is simulated until the provider is chosen.' : 'Join when you are ready.'}</span>
        </div>
        <div className="self">{cam ? 'You' : 'Camera off'}</div>
      </div>
      <div className="row-wrap">
        {state !== 'connected' ? <Button variant="primary" onClick={join} loading={state === 'joining'}>Join video room</Button> : (<>
          <Button variant="ghost" aria-pressed={!mic} onClick={() => { setMic(!mic); adapter.current.setMic(!mic); }}>{mic ? 'Mute' : 'Unmute'}</Button>
          <Button variant="ghost" aria-pressed={!cam} onClick={() => { setCam(!cam); adapter.current.setCamera(!cam); }}>{cam ? 'Camera off' : 'Camera on'}</Button>
          <Button variant="danger" onClick={() => { void adapter.current.leave(); setState('ended'); }}>Leave room</Button>
        </>)}
      </div>
    </Card>
  );
}

const rxSchema = z.object({
  diagnosis: z.string().trim().min(2, 'Diagnosis is required'),
  medicines: z.array(z.object({
    name: z.string().trim().min(2, 'Medicine name'), dose: z.string().trim().min(1, 'Dose'), frequency: z.string().trim().min(1, 'Frequency'),
    days: z.coerce.number().int().min(1, 'Days ≥ 1').max(365), notes: z.string().optional(),
  })),
  advice: z.string(), tests: z.string(), followUpInDays: z.coerce.number().int().min(0).max(365).optional(),
});
type Rx = z.infer<typeof rxSchema>;
const FREQ = ['1-0-0', '0-1-0', '0-0-1', '1-0-1', '1-1-1', '0-0-0-1 (SOS)', 'Once a week'];

export function PrescriptionWriter({ booking, onSaved }: { booking: Booking; onSaved: () => void }) {
  const toast = useToast();
  const { register, control, handleSubmit, formState: { errors } } = useForm<Rx>({ resolver: zodResolver(rxSchema) as never, defaultValues: { diagnosis: '', medicines: [{ name: '', dose: '1 tab', frequency: '1-0-1', days: 5, notes: 'After food' }], advice: '', tests: '', followUpInDays: 7 } });
  const meds = useFieldArray({ control, name: 'medicines' });
  const m = useMutation({
    mutationFn: (v: Rx) => doctor.prescription(booking.id, { diagnosis: v.diagnosis, medicines: v.medicines.map((x) => ({ ...x, days: Number(x.days) })), advice: v.advice, tests: v.tests.split(',').map((s) => s.trim()).filter(Boolean), followUpInDays: v.followUpInDays || null }),
    onSuccess: () => { toast.ok('Prescription signed and sent to the patient’s app'); onSaved(); },
    onError: (e) => toast.error(errorText(e)),
  });
  return (
    <Card title="Prescription">
      <form className="stack" noValidate onSubmit={handleSubmit((v) => m.mutate(v))}>
        <Field label="Diagnosis" error={errors.diagnosis?.message}>{(id) => <Input id={id} {...register('diagnosis')} invalid={!!errors.diagnosis} />}</Field>
        <div className="stack-sm">
          <span className="label">Medicines</span>
          <div className="table-wrap inner">
            <table className="dt rx-table"><caption className="sr-only">Medicines</caption>
              <thead><tr><th scope="col">Medicine</th><th scope="col">Dose</th><th scope="col">Frequency</th><th scope="col">Days</th><th scope="col">Notes</th><th scope="col"><span className="sr-only">Remove</span></th></tr></thead>
              <tbody>
                {meds.fields.map((f, i) => (
                  <tr key={f.id}>
                    <td style={{ minWidth: 160 }}><Input className="sm" aria-label={`Medicine ${i + 1} name`} {...register(`medicines.${i}.name`)} invalid={!!errors.medicines?.[i]?.name} placeholder="Name and strength" /></td>
                    <td style={{ minWidth: 80 }}><Input className="sm" aria-label={`Medicine ${i + 1} dose`} {...register(`medicines.${i}.dose`)} invalid={!!errors.medicines?.[i]?.dose} /></td>
                    <td style={{ minWidth: 110 }}><Select className="sm" aria-label={`Medicine ${i + 1} frequency`} {...register(`medicines.${i}.frequency`)}>{FREQ.map((x) => <option key={x}>{x}</option>)}</Select></td>
                    <td style={{ width: 70 }}><Input className="sm" type="number" min={1} aria-label={`Medicine ${i + 1} days`} {...register(`medicines.${i}.days`)} invalid={!!errors.medicines?.[i]?.days} /></td>
                    <td style={{ minWidth: 110 }}><Input className="sm" aria-label={`Medicine ${i + 1} notes`} {...register(`medicines.${i}.notes`)} /></td>
                    <td><Button size="sm" variant="link" onClick={() => meds.remove(i)} aria-label={`Remove medicine ${i + 1}`}>✕</Button></td>
                  </tr>
                ))}
                {!meds.fields.length && <tr><td colSpan={6} className="muted small">No medicines. Advice only.</td></tr>}
              </tbody>
            </table>
          </div>
          {errors.medicines && <div className="small" role="alert" style={{ color: 'var(--bad-fg)', fontWeight: 700 }}>Complete every medicine row (name, dose, frequency, days).</div>}
          <Button size="sm" variant="ghost" onClick={() => meds.append({ name: '', dose: '1 tab', frequency: '1-0-1', days: 5, notes: '' })} style={{ alignSelf: 'flex-start' }}>+ Add medicine</Button>
        </div>
        <Field label="Advice">{(id) => <Textarea id={id} rows={3} {...register('advice')} placeholder="Diet, rest, warning signs…" />}</Field>
        <div className="grid-2">
          <Field label="Tests to do" hint="Comma separated; the patient can book them in the app">{(id, d) => <Input id={id} aria-describedby={d} {...register('tests')} placeholder="HbA1c, Lipid profile" />}</Field>
          <Field label="Follow-up in (days)" error={errors.followUpInDays?.message}>{(id) => <Input id={id} type="number" min={0} {...register('followUpInDays')} />}</Field>
        </div>
        {m.isSuccess ? <div className="note info" role="status">Signed and sent to the patient’s app. A prescription can be written once per visit.</div>
          : <Button type="submit" variant="primary" size="lg" loading={m.isPending}>Sign and send</Button>}
      </form>
    </Card>
  );
}

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MEALS = ['Breakfast', 'Lunch', 'Snack', 'Dinner'];
export function DietPlanWriter({ booking, onSaved }: { booking: Booking; onSaved: () => void }) {
  const toast = useToast();
  const [goals, setGoals] = useState('');
  const [plan, setPlan] = useState<Record<string, string>>({});
  const [videoIds, setVideoIds] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const videos = useQuery({ queryKey: ['diet', 'videos'], queryFn: () => catalog.dietVideos() });
  const m = useMutation({
    mutationFn: () => doctor.dietPlan(booking.id, { goals, videoIds, weekPlan: DAYS.map((d) => ({ day: d, meals: MEALS.map((s) => ({ slot: s, items: plan[`${d}.${s}`] ?? '' })).filter((x) => x.items) })) }),
    onSuccess: () => { toast.ok('Diet plan sent to the patient’s app'); onSaved(); },
    onError: (e) => toast.error(errorText(e)),
  });
  const copyMon = () => setPlan((p) => { const n = { ...p }; for (const d of DAYS.slice(1)) for (const s of MEALS) n[`${d}.${s}`] = p[`Mon.${s}`] ?? ''; return n; });
  return (
    <Card title="Diet plan" action={<Button size="sm" variant="ghost" onClick={copyMon}>Copy Monday to all days</Button>}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (goals.trim().length < 3) { setErr('Write the goals for this plan.'); return; } setErr(null); m.mutate(); }}>
        <Field label="Goals" error={err ?? undefined}>{(id) => <Textarea id={id} rows={2} value={goals} onChange={(e) => setGoals(e.target.value)} placeholder="HbA1c under 6.5, lose 3 kg in 8 weeks, vegetarian, Kerala food" invalid={!!err} />}</Field>
        <div className="table-wrap inner">
          <table className="dt"><caption className="sr-only">Week plan</caption>
            <thead><tr><th scope="col">Day</th>{MEALS.map((s) => <th key={s} scope="col">{s}</th>)}</tr></thead>
            <tbody>{DAYS.map((d) => (
              <tr key={d}><th scope="row">{d}</th>{MEALS.map((s) => (
                <td key={s} style={{ minWidth: 140 }}><Input className="sm" aria-label={`${d} ${s}`} value={plan[`${d}.${s}`] ?? ''} onChange={(e) => setPlan({ ...plan, [`${d}.${s}`]: e.target.value })} /></td>
              ))}</tr>
            ))}</tbody>
          </table>
        </div>
        <fieldset className="stack-sm" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="label" style={{ marginBottom: 6 }}>Cooking videos to share</legend>
          {videos.isPending ? <SkeletonRows rows={2} h={30} /> : videos.isError ? <ErrorState error={videos.error} onRetry={() => videos.refetch()} /> : (
            <div className="row-wrap">{videos.data.items.map((v) => (
              <label key={v.id} className="check small"><input type="checkbox" checked={videoIds.includes(v.id)} onChange={(e) => setVideoIds(e.target.checked ? [...videoIds, v.id] : videoIds.filter((x) => x !== v.id))} />{v.title}</label>
            ))}</div>
          )}
        </fieldset>
        {m.isSuccess ? <div className="note info" role="status">Sent to the patient’s app. A diet plan can be written once per call.</div>
          : <Button type="submit" variant="primary" size="lg" loading={m.isPending}>Send diet plan</Button>}
      </form>
    </Card>
  );
}
