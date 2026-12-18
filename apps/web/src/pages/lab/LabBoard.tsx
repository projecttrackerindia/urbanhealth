import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { nextStatuses, STATUS_LABEL, type BookingStatus } from '@uh/shared';
import { lab } from '@/api/endpoints';
import type { Booking, LabFlag } from '@/api/types';
import { useAuth } from '@/auth';
import { modeLabel } from '@/components/bookings';
import { BookingDrawer } from '@/components/BookingDrawer';
import { Button, Chip, ConfirmDialog, Dialog, Empty, ErrorState, Field, Input, Kpi, PageHeader, Select, SkeletonRows, StatusChip, errorText } from '@/components/ui';
import { useToast } from '@/components/toast';
import { istToUtc, longDay, time, todayYmd } from '@/lib/format';
import { useUrlState } from '@/lib/useUrlState';

const COLUMNS: { title: string; statuses: BookingStatus[] }[] = [
  { title: 'To assign or check in', statuses: ['pending_payment', 'confirmed'] },
  { title: 'Collector out', statuses: ['collector_assigned', 'collector_on_way', 'collector_arrived'] },
  { title: 'Sample in', statuses: ['checked_in', 'sample_collected'] },
  { title: 'Processing', statuses: ['processing'] },
  { title: 'Done', statuses: ['report_ready', 'sample_rejected', 'no_show', 'cancelled_by_patient', 'cancelled_by_clinic', 'rescheduled', 'payment_failed'] },
];
const ACTION_LABEL: Partial<Record<BookingStatus, string>> = {
  checked_in: 'Check in', collector_on_way: 'On the way', collector_arrived: 'Arrived', sample_collected: 'Sample collected', processing: 'Start processing',
  sample_rejected: 'Reject sample', no_show: 'No-show', cancelled_by_clinic: 'Cancel',
};
const DANGER: BookingStatus[] = ['sample_rejected', 'no_show', 'cancelled_by_clinic'];
/** Put a changed booking straight into every cached board so no stale card keeps old actions. Keeps list-only fields. */
const patchBoard = (qc: QueryClient, b: Booking) =>
  qc.setQueriesData<Booking[]>({ queryKey: ['lab', 'bookings'] }, (d) => d?.map((x) => (x.id === b.id ? { ...x, ...b, testNames: b.testNames ?? x.testNames, collectorName: b.collectorName ?? x.collectorName, address: b.address ?? x.address, patient: { ...x.patient, ...b.patient, phone: b.patient.phone ?? x.patient.phone } } : x)));

export function LabBoard() {
  const { role } = useAuth();
  const [f, setF] = useUrlState({ date: todayYmd(), q: '' });
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['lab', 'bookings', f], queryFn: () => lab.bookings({ date: f.date, q: f.q || undefined }), refetchInterval: 20_000, placeholderData: (p) => p });
  const [assign, setAssign] = useState<Booking | null>(null);
  const [upload, setUpload] = useState<Booking | null>(null);
  const [view, setView] = useState<Booking | null>(null);
  const [confirm, setConfirm] = useState<{ b: Booking; to: BookingStatus } | null>(null);
  const move = useMutation({
    mutationFn: ({ b, to }: { b: Booking; to: BookingStatus }) => lab.status(b.id, to),
    onSuccess: (b) => { patchBoard(qc, b); setConfirm(null); toast.ok(`${b.code}: ${STATUS_LABEL[b.status]}`); void qc.invalidateQueries({ queryKey: ['lab'] }); },
    onError: (e) => toast.error(errorText(e)),
  });
  const r = role === 'hospital_admin' ? 'hospital_admin' : 'lab_staff';
  const list = q.data ?? [];
  const n = (s: BookingStatus[]) => list.filter((b) => s.includes(b.status)).length;
  const run = (b: Booking, to: BookingStatus) => (DANGER.includes(to) ? setConfirm({ b, to }) : move.mutate({ b, to }));

  return (
    <div className="stack-lg">
      <PageHeader title="Lab bookings" sub={longDay(istToUtc(f.date, '12:00'))}
        actions={<>
          <Field label="Search" srLabel>{(id) => <Input id={id} type="search" placeholder="Booking ID or patient" defaultValue={f.q} onChange={(e) => setF({ q: e.target.value })} style={{ width: 240, background: '#fff', boxShadow: 'none' }} />}</Field>
          <Field label="Date" srLabel>{(id) => <Input id={id} type="date" value={f.date} onChange={(e) => setF({ date: e.target.value || todayYmd() })} style={{ width: 160, background: '#fff', boxShadow: 'none' }} />}</Field>
        </>} />
      <div className="grid-4">
        <Kpi label="Home visits" value={list.filter((b) => b.mode === 'home').length} />
        <Kpi label="Collected" value={n(['sample_collected', 'processing', 'report_ready'])} tone="green" />
        <Kpi label="Reports due" value={n(['sample_collected', 'processing'])} tone="blue" />
        <Kpi label="Need a collector" value={list.filter((b) => b.mode === 'home' && b.status === 'confirmed').length} tone={list.some((b) => b.mode === 'home' && b.status === 'confirmed') ? 'warn' : undefined} />
      </div>
      {q.isPending ? <SkeletonRows rows={5} h={80} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !list.length ? <div className="card"><Empty title="No lab bookings for this day" icon="🧪" /></div> : (
        <div className="board c5">
          {COLUMNS.map((c) => {
            const items = list.filter((b) => c.statuses.includes(b.status));
            return (
              <section key={c.title} className="queue-col" aria-label={c.title}>
                <div className="row between"><h2 className="eyebrow">{c.title}</h2><span className="chip">{items.length}</span></div>
                {!items.length && <div className="small muted strong">Empty</div>}
                {items.map((b) => {
                  const nx = nextStatuses(b.type, b.mode, b.status, r);
                  return (
                    <article key={b.id} className="queue-card" aria-label={`${b.code} ${b.patient.name}`}>
                      <div className="top"><button className="list-btn" style={{ padding: 0 }} onClick={() => setView(b)}>{b.code} · {b.patient.name}</button><span className="num">{time(b.startsAt)}</span></div>
                      <div className="small muted strong">{(b.testNames ?? []).join(', ')}</div>
                      <div className="row-wrap" style={{ gap: 6 }}>
                        <Chip tone={b.mode === 'home' ? 'info' : 'neutral'}>{modeLabel(b)}</Chip>
                        <StatusChip status={b.status} />
                        {b.collectorName && <Chip tone="violet">{b.collectorName}</Chip>}
                      </div>
                      <div className="row-wrap" style={{ gap: 6 }}>
                        {nx.includes('collector_assigned') && <Button size="sm" variant="dark" onClick={() => setAssign(b)}>{b.status === 'collector_assigned' ? 'Reassign' : 'Assign collector'}</Button>}
                        {nx.includes('report_ready') && <Button size="sm" variant="primary" onClick={() => setUpload(b)}>Upload report</Button>}
                        {nx.filter((s) => ACTION_LABEL[s] && s !== 'collector_assigned').map((s) => (
                          <Button key={s} size="sm" variant={DANGER.includes(s) ? 'ghost' : 'dark'} onClick={() => run(b, s)} disabled={move.isPending}>{ACTION_LABEL[s]}</Button>
                        ))}
                      </div>
                    </article>
                  );
                })}
              </section>
            );
          })}
        </div>
      )}
      {assign && <AssignDialog booking={assign} onClose={() => setAssign(null)} />}
      {upload && <ReportDialog booking={upload} onClose={() => setUpload(null)} />}
      <BookingDrawer booking={view} onClose={() => setView(null)} />
      <ConfirmDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)} danger loading={move.isPending}
        title={confirm ? `${ACTION_LABEL[confirm.to]} for ${confirm.b.code}?` : ''} confirmLabel={confirm ? ACTION_LABEL[confirm.to] : ''}
        description={confirm?.to === 'sample_rejected' ? 'The patient gets a free re-collection booking and is told on WhatsApp.' : confirm?.to === 'cancelled_by_clinic' ? 'The patient is refunded in full, including the platform fee.' : 'No refund is given for a no-show.'}
        onConfirm={() => confirm && move.mutate(confirm)} />
    </div>
  );
}

function AssignDialog({ booking, onClose }: { booking: Booking; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const cols = useQuery({ queryKey: ['lab', 'collectors'], queryFn: lab.collectors });
  const [pick, setPick] = useState(booking.collectorUserId ?? '');
  const m = useMutation({
    mutationFn: () => lab.assign(booking.id, pick),
    onSuccess: (b) => { const nm = cols.data?.find((u) => u.id === pick)?.name ?? null; patchBoard(qc, { ...b, collectorName: nm }); toast.ok(`${b.code} assigned to ${cols.data?.find((u) => u.id === pick)?.name ?? 'collector'}`); void qc.invalidateQueries({ queryKey: ['lab'] }); onClose(); },
    onError: (e) => toast.error(errorText(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Assign collector · ${booking.code}`} description={`${booking.patient.name} · ${time(booking.startsAt)} · ${booking.address ?? ''}`}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!pick} loading={m.isPending} onClick={() => m.mutate()}>Assign</Button></>}>
      {cols.isPending ? <SkeletonRows rows={2} /> : cols.isError ? <ErrorState error={cols.error} onRetry={() => cols.refetch()} /> : !cols.data.length ? <Empty title="No active collectors" icon="🛵">Invite a collector in Staff and access.</Empty> : (
        <Field label="Collector">{(id) => <Select id={id} value={pick} onChange={(e) => setPick(e.target.value)}><option value="">Choose…</option>{cols.data.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select>}</Field>
      )}
    </Dialog>
  );
}

export function ReportDialog({ booking, onClose }: { booking: Booking; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [inRange, setInRange] = useState('');
  const [flags, setFlags] = useState<LabFlag[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: () => lab.uploadReport(booking.id, file!, { inRange: Number(inRange), flagged: flags.filter((x) => x.name.trim()) }),
    onSuccess: (r) => { patchBoard(qc, r.booking); toast.ok(`Report for ${booking.code} sent to the patient`); void qc.invalidateQueries({ queryKey: ['lab'] }); onClose(); },
    onError: (e) => toast.error(errorText(e)),
  });
  const submit = () => {
    if (!file) return setErr('Attach the report PDF.');
    if (file.type && file.type !== 'application/pdf') return setErr('The report must be a PDF.');
    if (inRange === '' || Number(inRange) < 0) return setErr('Enter how many values are in range.');
    if (flags.some((x) => x.name.trim() && (!x.value.trim() || !x.range.trim()))) return setErr('Each flagged value needs a value and a normal range.');
    setErr(null); m.mutate();
  };
  const flagged = flags.filter((x) => x.name.trim()).length;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} wide title={`Upload report · ${booking.code}`} description={`${booking.patient.name} · ${(booking.testNames ?? []).join(', ')}`}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={m.isPending} onClick={submit}>Release report</Button></>}>
      <div className="stack">
        <label className="dropzone">
          <input type="file" accept="application/pdf" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} aria-label="Report PDF" />
          {file ? <>📄 {file.name} · {(file.size / 1024).toFixed(0)} KB</> : 'Choose the report PDF'}
        </label>
        <Field label="Values in range">{(id) => <Input id={id} type="number" min={0} value={inRange} onChange={(e) => setInRange(e.target.value)} style={{ maxWidth: 160 }} />}</Field>
        <div className="stack-sm">
          <span className="label">Flagged values</span>
          {flags.map((x, i) => (
            <div key={i} className="row" style={{ gap: 6 }}>
              <Input className="sm" aria-label={`Flag ${i + 1} parameter`} placeholder="Parameter" value={x.name} onChange={(e) => setFlags(flags.map((y, j) => (j === i ? { ...y, name: e.target.value } : y)))} />
              <Input className="sm" aria-label={`Flag ${i + 1} value`} placeholder="Value" value={x.value} onChange={(e) => setFlags(flags.map((y, j) => (j === i ? { ...y, value: e.target.value } : y)))} />
              <Input className="sm" aria-label={`Flag ${i + 1} normal range`} placeholder="Normal range" value={x.range} onChange={(e) => setFlags(flags.map((y, j) => (j === i ? { ...y, range: e.target.value } : y)))} />
              <Button size="sm" variant="link" aria-label={`Remove flag ${i + 1}`} onClick={() => setFlags(flags.filter((_, j) => j !== i))}>✕</Button>
            </div>
          ))}
          <Button size="sm" variant="ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setFlags([...flags, { name: '', value: '', range: '' }])}>+ Add flagged value</Button>
        </div>
        <div className={`note ${flagged ? 'warn' : 'info'}`} role="status">Summary for the patient: {inRange || 0} in range · {flagged} flagged</div>
        {err && <div className="note bad" role="alert">{err}</div>}
      </div>
    </Dialog>
  );
}
