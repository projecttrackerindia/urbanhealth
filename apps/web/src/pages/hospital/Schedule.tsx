import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { hospital } from '@/api/endpoints';
import { isApiError } from '@/api/http';
import type { AffectedBooking, Leave, Provider, ScheduleBlock, ScheduleMode } from '@/api/types';
import { AffectedBookingsDialog } from '@/components/bookings';
import { LeaveDialog, type LeaveInput } from '@/components/LeaveDialog';
import { Button, Card, Checkbox, ConfirmDialog, Dialog, Empty, ErrorState, Field, Input, PageHeader, Select, SkeletonRows, errorText, useConfirm } from '@/components/ui';
import { useToast } from '@/components/toast';
import { dateTime, istWeekday, money, paiseFromRupees, rupeesFromPaise } from '@/lib/format';
import { useUrlState } from '@/lib/useUrlState';

// Monday-first display order; values are JS weekdays (0 = Sunday) as stored by the API.
const DAYS: [number, string][] = [[1, 'MON'], [2, 'TUE'], [3, 'WED'], [4, 'THU'], [5, 'FRI'], [6, 'SAT'], [0, 'SUN']];
const SLOT_LENGTHS = [10, 15, 20, 30, 45, 60];
type Draft = ScheduleBlock & { key: string };
let k = 0;
const withKey = (b: ScheduleBlock): Draft => ({ ...b, key: `b${++k}` });
const mins = (t: string) => { const [h, m] = t.split(':').map(Number); return h! * 60 + m!; };

/** Validate the week locally before sending (end after start, no overlaps on a day). */
export function validateWeek(blocks: ScheduleBlock[]): string | null {
  for (const b of blocks) if (mins(b.end) <= mins(b.start)) return `End must be after start on ${DAYS.find((d) => d[0] === b.weekday)?.[1]} (${b.start}–${b.end}).`;
  for (const a of blocks) for (const b of blocks) if (a !== b && a.weekday === b.weekday && mins(a.start) < mins(b.end) && mins(b.start) < mins(a.end)) return `Two blocks overlap on ${DAYS.find((d) => d[0] === a.weekday)?.[1]}.`;
  return null;
}

export function Schedule() {
  const [{ provider: pid }, setUrl] = useUrlState({ provider: '' });
  const providers = useQuery({ queryKey: ['hospital', 'providers', 'all'], queryFn: () => hospital.providers({ limit: 100 }) });
  const list = (providers.data?.items ?? []).filter((p) => p.status !== 'inactive');
  const current = list.find((p) => p.id === pid) ?? list[0];
  useEffect(() => { if (!pid && current) setUrl({ provider: current.id }); }, [pid, current, setUrl]);

  return (
    <div className="stack-lg">
      <PageHeader title="Schedule" sub="Weekly clinic and video hours, slot rules and leave"
        actions={
          <Field label="Doctor" srLabel>{(id) => (
            <Select id={id} value={current?.id ?? ''} onChange={(e) => setUrl({ provider: e.target.value })} style={{ minWidth: 280, background: '#fff', boxShadow: 'none' }} disabled={!list.length}>
              {list.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.kind === 'dietitian' ? 'Dietitian' : p.qualification}</option>)}
            </Select>
          )}</Field>
        } />
      {providers.isPending ? <SkeletonRows rows={6} h={60} /> : providers.isError ? <ErrorState error={providers.error} onRetry={() => providers.refetch()} />
        : !current ? <Empty title="Add a doctor first" icon="🩺" /> : <ScheduleEditor key={current.id} provider={current} />}
    </div>
  );
}

export function ScheduleEditor({ provider }: { provider: Provider }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['hospital', 'schedule', provider.id], queryFn: () => hospital.schedule(provider.id) });
  const leaves = useQuery({ queryKey: ['hospital', 'leave', provider.id], queryFn: () => hospital.leaves(provider.id) });
  const [blocks, setBlocks] = useState<Draft[] | null>(null);
  const [slotMinutes, setSlotMinutes] = useState(15);
  const [perSlot, setPerSlot] = useState(1);
  const [clinicFee, setClinicFee] = useState(rupeesFromPaise(provider.clinicFeePaise));
  const [videoFee, setVideoFee] = useState(rupeesFromPaise(provider.videoFeePaise));
  const [followUp, setFollowUp] = useState(provider.freeFollowUpDays > 0);
  const [localErr, setLocalErr] = useState<string | null>(null);
  const [affected, setAffected] = useState<{ kind: 'schedule' | 'leave'; bookings: AffectedBooking[]; leave?: LeaveInput } | null>(null);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const delLeave = useConfirm<Leave>();
  const [editing, setEditing] = useState<Draft | null>(null);

  useEffect(() => {
    if (q.data && blocks === null) {
      setBlocks(q.data.blocks.map(withKey));
      const first = q.data.blocks[0];
      if (first) { setSlotMinutes(first.slotMinutes); setPerSlot(first.perSlot); }
    }
  }, [q.data, blocks]);
  const dirty = useMemo(() => JSON.stringify((blocks ?? []).map(({ key: _k, id: _i, providerId: _p, ...b }) => ({ ...b, slotMinutes, perSlot }))) !==
    JSON.stringify((q.data?.blocks ?? []).map(({ id: _i, providerId: _p, ...b }) => b)), [blocks, q.data, slotMinutes, perSlot]);

  const payload = (): ScheduleBlock[] => (blocks ?? []).map((b) => ({ weekday: b.weekday, start: b.start, end: b.end, mode: b.mode, slotMinutes, perSlot, branchId: b.branchId ?? null }));
  const saveSched = useMutation({
    mutationFn: async (apply: boolean) => {
      const r = await hospital.putSchedule(provider.id, payload(), apply);
      const fees = { clinicFeePaise: paiseFromRupees(clinicFee || 0), videoFeePaise: paiseFromRupees(videoFee || 0), freeFollowUpDays: followUp ? (provider.freeFollowUpDays || 7) : 0 };
      if (fees.clinicFeePaise !== provider.clinicFeePaise || fees.videoFeePaise !== provider.videoFeePaise || fees.freeFollowUpDays !== provider.freeFollowUpDays) await hospital.updateProvider(provider.id, fees);
      return r;
    },
    onSuccess: (r) => {
      setAffected(null); setBlocks(r.blocks.map(withKey));
      toast.ok(r.cancelled ? `Schedule saved. ${r.cancelled} booking(s) cancelled and refunded.` : 'Schedule saved');
      void qc.invalidateQueries({ queryKey: ['hospital'] });
    },
    onError: (e) => {
      if (isApiError(e) && e.status === 409 && e.code === 'affected_bookings') setAffected({ kind: 'schedule', bookings: (e.details as { bookings: AffectedBooking[] }).bookings });
      else toast.error(errorText(e));
    },
  });
  const addLeave = useMutation({
    mutationFn: ({ v, apply }: { v: LeaveInput; apply: boolean }) => hospital.addLeave(provider.id, v, apply),
    onSuccess: (r) => {
      setAffected(null); setLeaveOpen(false);
      toast.ok(r.cancelled ? `Leave added. ${r.cancelled} patient(s) told on WhatsApp and refunded.` : 'Leave added');
      void qc.invalidateQueries({ queryKey: ['hospital'] });
    },
    onError: (e, vars) => {
      if (isApiError(e) && e.status === 409 && e.code === 'affected_bookings') { setLeaveOpen(false); setAffected({ kind: 'leave', bookings: (e.details as { bookings: AffectedBooking[] }).bookings, leave: vars.v }); }
      else toast.error(errorText(e));
    },
  });
  const removeLeave = useMutation({
    mutationFn: (l: Leave) => hospital.deleteLeave(provider.id, l.id),
    onSuccess: () => { delLeave.close(); toast.ok('Leave removed'); void qc.invalidateQueries({ queryKey: ['hospital', 'leave', provider.id] }); },
    onError: (e) => toast.error(errorText(e)),
  });

  if (q.isPending || blocks === null) return <SkeletonRows rows={5} h={60} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;

  const update = (key: string, patch: Partial<Draft>) => setBlocks((bs) => bs!.map((b) => (b.key === key ? { ...b, ...patch } : b)));
  const add = (weekday: number, mode: ScheduleMode) => setBlocks((bs) => [...bs!, withKey({ weekday, mode, start: mode === 'clinic' ? '09:00' : '16:00', end: mode === 'clinic' ? '12:00' : '18:00', slotMinutes, perSlot })]);
  const copyMonday = () => setBlocks((bs) => {
    const mon = bs!.filter((b) => b.weekday === 1);
    return [...bs!.filter((b) => b.weekday === 1 || b.weekday === 0 || b.weekday === 6), ...[2, 3, 4, 5].flatMap((wd) => mon.map((b) => withKey({ ...b, id: undefined, weekday: wd })))];
  });
  const save = () => {
    const err = validateWeek(payload());
    setLocalErr(err);
    if (!err) saveSched.mutate(false);
  };
  const leaveOn = (wd: number) => (leaves.data ?? []).filter((l: Leave) => new Date(l.to) > new Date()).some((l: Leave) => {
    const f = new Date(l.from); const t = new Date(l.to);
    for (let d = new Date(Math.max(f.getTime(), Date.now())); d <= t && d.getTime() - Date.now() < 7 * 86400000; d = new Date(d.getTime() + 86400000)) if (istWeekday(d) === wd) return true;
    return false;
  });

  return (
    <div className="split">
      <div className="stack">
        <Card title={<div className="row between" style={{ width: '100%' }}><h2>Week</h2><div className="row-wrap"><Button size="sm" variant="ghost" onClick={copyMonday}>Copy Monday to Tue–Fri</Button></div></div>}>
          <div className="week" role="group" aria-label="Weekly schedule">
            {DAYS.map(([wd, label]) => {
              const day = blocks.filter((b) => b.weekday === wd).sort((a, b) => a.start.localeCompare(b.start));
              return (
                <div key={wd} className="day" aria-label={label}>
                  <h3>{label}</h3>
                  {leaveOn(wd) && <div className="block leave">Leave this week</div>}
                  {!day.length && <div className="small muted strong">Off</div>}
                  {day.map((b) => (
                    <div key={b.key} className={`block ${b.mode}`}>
                      <button className="x" onClick={() => setBlocks((bs) => bs!.filter((x) => x.key !== b.key))} aria-label={`Remove ${label} ${b.start} block`}>✕</button>
                      <button className="block-btn" onClick={() => setEditing(b)} aria-label={`Edit ${label} ${b.mode} ${b.start} to ${b.end}`}>
                        <span>{b.mode === 'clinic' ? 'Clinic' : 'Video'}</span><span className="num">{b.start}–{b.end}</span>
                      </button>
                    </div>
                  ))}
                  <div className="stack-sm" style={{ marginTop: 'auto' }}>
                    {provider.kind === 'doctor' && <Button size="sm" variant="ghost" onClick={() => add(wd, 'clinic')} aria-label={`Add clinic block on ${label}`}>+ Clinic</Button>}
                    <Button size="sm" variant="ghost" onClick={() => add(wd, 'video')} aria-label={`Add video block on ${label}`}>+ Video</Button>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="legend"><span><i style={{ background: '#DCE6FF' }} />Clinic visit</span><span><i style={{ background: '#E2F8EC' }} />Video consult</span><span><i style={{ background: 'var(--warn-bg)' }} />Leave</span></div>
        </Card>
        <Card title="Leave and holidays" action={<Button size="sm" onClick={() => setLeaveOpen(true)}>+ Leave or holiday</Button>}>
          {leaves.isPending ? <SkeletonRows rows={2} /> : leaves.isError ? <ErrorState error={leaves.error} onRetry={() => leaves.refetch()} /> : !leaves.data?.length ? <div className="muted small strong">No leave planned.</div> : (
            <div className="table-wrap plain">
              <table className="dt"><caption className="sr-only">Leave</caption>
                <thead><tr><th scope="col">From</th><th scope="col">To</th><th scope="col">Reason</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>{leaves.data!.map((l: Leave) => (
                  <tr key={l.id}><th scope="row" className="nowrap">{dateTime(l.from)}</th><td className="nowrap">{dateTime(l.to)}</td><td>{l.reason}</td>
                    <td className="r">{l.started ? <span className="small muted strong">In progress</span> : <Button size="sm" variant="ghost" onClick={() => delLeave.ask(l)} aria-label={`Remove leave from ${dateTime(l.from)}`}>Remove</Button>}</td></tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
      <Card title="Booking rules">
        <Field label="Slot length">{(id) => <Select id={id} value={slotMinutes} onChange={(e) => setSlotMinutes(Number(e.target.value))}>{SLOT_LENGTHS.map((m) => <option key={m} value={m}>{m} minutes</option>)}</Select>}</Field>
        <Field label="Patients per slot" error={perSlot < 1 || perSlot > 10 ? '1 to 10' : undefined}>{(id) => <Input id={id} type="number" min={1} max={10} value={perSlot} onChange={(e) => setPerSlot(Number(e.target.value))} />}</Field>
        <div className="grid-2">
          {provider.kind === 'doctor' && <Field label="Clinic fee (₹)">{(id) => <Input id={id} type="number" min={0} value={clinicFee} onChange={(e) => setClinicFee(e.target.value)} />}</Field>}
          <Field label="Video fee (₹)">{(id) => <Input id={id} type="number" min={0} value={videoFee} onChange={(e) => setVideoFee(e.target.value)} />}</Field>
        </div>
        <Checkbox label={`Free follow-up within ${provider.freeFollowUpDays || 7} days`} checked={followUp} onChange={(e) => setFollowUp(e.target.checked)} />
        <div className="note">Current fees: clinic {money(provider.clinicFeePaise)} · video {money(provider.videoFeePaise)}. Changing hours over booked slots asks to cancel those patients. They are told on WhatsApp and refunded in full.</div>
        {localErr && <div className="note bad" role="alert">{localErr}</div>}
        <Button variant="primary" size="lg" block onClick={save} loading={saveSched.isPending && !affected}>Save schedule</Button>
        {dirty && <div className="small muted strong" role="status">Unsaved changes</div>}
      </Card>

      {editing && <BlockDialog block={editing} kind={provider.kind} onClose={() => setEditing(null)} onSave={(patch) => { update(editing.key, patch); setEditing(null); }} />}
      <LeaveDialog open={leaveOpen} onOpenChange={setLeaveOpen} busy={addLeave.isPending} onSubmit={(v) => addLeave.mutate({ v, apply: false })}
        note={`${provider.name} will not be bookable during this time.`} />
      <AffectedBookingsDialog open={!!affected} onOpenChange={(o) => !o && setAffected(null)} bookings={affected?.bookings ?? []}
        applying={saveSched.isPending || addLeave.isPending}
        onApply={() => (affected?.kind === 'leave' && affected.leave ? addLeave.mutate({ v: affected.leave, apply: true }) : saveSched.mutate(true))} />
      <ConfirmDialog open={delLeave.open} onOpenChange={delLeave.setOpen} title="Remove this leave?" description="Slots in this period become bookable again. Cancelled bookings are not restored."
        confirmLabel="Remove leave" loading={removeLeave.isPending} onConfirm={() => delLeave.target && removeLeave.mutate(delLeave.target)} />
    </div>
  );
}

function BlockDialog({ block, kind, onClose, onSave }: { block: Draft; kind: Provider['kind']; onClose: () => void; onSave: (p: Partial<Draft>) => void }) {
  const [mode, setMode] = useState<ScheduleMode>(block.mode);
  const [start, setStart] = useState(block.start);
  const [end, setEnd] = useState(block.end);
  const bad = mins(end) <= mins(start);
  const day = DAYS.find((d) => d[0] === block.weekday)?.[1] ?? '';
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Edit ${day} block`}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={bad} onClick={() => onSave({ mode, start, end })}>Apply</Button></>}>
      <div className="grid-3">
        <Field label="Type">{(id) => <Select id={id} value={mode} onChange={(e) => setMode(e.target.value as ScheduleMode)}>{kind === 'doctor' && <option value="clinic">Clinic</option>}<option value="video">Video</option></Select>}</Field>
        <Field label="Start">{(id) => <Input id={id} type="time" step={300} value={start} onChange={(e) => setStart(e.target.value)} />}</Field>
        <Field label="End" error={bad ? 'End must be after start' : undefined}>{(id) => <Input id={id} type="time" step={300} value={end} onChange={(e) => setEnd(e.target.value)} invalid={bad} />}</Field>
      </div>
    </Dialog>
  );
}
