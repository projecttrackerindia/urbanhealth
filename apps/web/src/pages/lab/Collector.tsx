import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { nextStatuses, STATUS_LABEL, type BookingStatus } from '@uh/shared';
import { lab } from '@/api/endpoints';
import type { Booking } from '@/api/types';
import { useAuth } from '@/auth';
import { Button, Chip, ConfirmDialog, Empty, ErrorState, Kpi, PageSkeleton, StatusChip, errorText } from '@/components/ui';
import { useToast } from '@/components/toast';
import { fmt, time12 } from '@/lib/format';

const OPEN: BookingStatus[] = ['collector_assigned', 'collector_on_way'];
// "Arrived" is a step on the collector's phone only; the state machine goes on_way → sample_collected.
const ARRIVED_KEY = 'uh_arrived';
const readArrived = (): string[] => { try { return JSON.parse(localStorage.getItem(ARRIVED_KEY) ?? '[]'); } catch { return []; } };

export function Collector() {
  const { role } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['lab', 'collector'], queryFn: lab.collectorToday, refetchInterval: 30_000 });
  const [arrived, setArrived] = useState<string[]>(readArrived);
  const [noShow, setNoShow] = useState<Booking | null>(null);
  const markArrived = (id: string) => { const n = [...arrived, id]; setArrived(n); localStorage.setItem(ARRIVED_KEY, JSON.stringify(n)); toast.info('Marked as arrived'); };
  const move = useMutation({
    mutationFn: ({ b, to }: { b: Booking; to: BookingStatus }) => lab.status(b.id, to),
    onSuccess: (b) => { setNoShow(null); toast.ok(`${b.patient.name}: ${STATUS_LABEL[b.status]}`); void qc.invalidateQueries({ queryKey: ['lab'] }); },
    onError: (e) => toast.error(errorText(e)),
  });
  if (q.isPending) return <PageSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const list = q.data;
  const next = list.find((b) => OPEN.includes(b.status));
  const later = list.filter((b) => b !== next);
  const r = role === 'lab_staff' ? 'lab_staff' : 'collector';
  return (
    <div className="stack-lg" style={{ maxWidth: 640 }}>
      <div className="stack-sm"><div className="eyebrow">Home visits · {fmt(new Date(), 'EEE d MMM')}</div><h1>Today's collections</h1></div>
      <div className="grid-3 keep">
        <Kpi label="Home visits" value={list.length} />
        <Kpi label="Collected" value={list.filter((b) => ['sample_collected', 'processing', 'report_ready'].includes(b.status)).length} tone="green" />
        <Kpi label="To go" value={list.filter((b) => OPEN.includes(b.status)).length} tone="blue" />
      </div>
      {!list.length && <div className="card"><Empty title="No visits assigned to you today" icon="🛵" /></div>}
      {next && (() => {
        const nx = nextStatuses(next.type, next.mode, next.status, r);
        const isArrived = arrived.includes(next.id);
        return (
          <section className="card dark" aria-label="Next stop">
            <div className="eyebrow" style={{ color: 'var(--on-dark-muted)' }}>Next stop · {time12(next.startsAt)}</div>
            <h2 style={{ fontSize: 24 }}>{next.patient.name}{next.patient.age ? `, ${next.patient.age}` : ''}</h2>
            <div style={{ fontWeight: 600 }}>{next.address ?? 'Address in booking'}</div>
            <div className="row-wrap">
              {(next.testNames ?? []).map((t) => <Chip key={t} tone="info">{t}</Chip>)}
              <StatusChip status={next.status} />
              {isArrived && next.status === 'collector_on_way' && <Chip tone="ok">Arrived</Chip>}
            </div>
            <div className="stack-sm">
              {next.address && <a className="btn" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(next.address)}`} target="_blank" rel="noreferrer">Navigate</a>}
              {nx.includes('collector_on_way') && <Button variant="primary" size="lg" block loading={move.isPending} onClick={() => move.mutate({ b: next, to: 'collector_on_way' })}>I'm on the way</Button>}
              {next.status === 'collector_on_way' && !isArrived && <Button variant="primary" size="lg" block onClick={() => markArrived(next.id)}>I've arrived</Button>}
              {nx.includes('sample_collected') && isArrived && <Button variant="success" size="lg" block loading={move.isPending} onClick={() => move.mutate({ b: next, to: 'sample_collected' })}>Sample collected</Button>}
              {nx.includes('no_show') && <Button variant="ghost" block onClick={() => setNoShow(next)}>Patient not at home</Button>}
            </div>
          </section>
        );
      })()}
      {later.length > 0 && (
        <section className="card" aria-label="Later today">
          <div className="eyebrow">Later today</div>
          {later.map((b) => (
            <div key={b.id} className="row" style={{ padding: '8px 0', borderBottom: '1px solid var(--line-soft)' }}>
              <span className="strong num nowrap" style={{ width: 76, flexShrink: 0 }}>{time12(b.startsAt)}</span>
              <span className="grow stack-sm" style={{ gap: 0 }}><span className="strong">{b.patient.name}</span><span className="small muted strong">{(b.testNames ?? []).join(', ')}</span></span>
              <StatusChip status={b.status} />
            </div>
          ))}
        </section>
      )}
      <ConfirmDialog open={!!noShow} onOpenChange={(o) => !o && setNoShow(null)} danger loading={move.isPending} title="Mark as no-show?" confirmLabel="Patient not at home"
        description="Call the patient first. A no-show gets no refund and cannot be undone." onConfirm={() => noShow && move.mutate({ b: noShow, to: 'no_show' })} />
    </div>
  );
}
