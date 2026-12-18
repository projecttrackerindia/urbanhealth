import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import type { Booking } from '@/api/types';
import { doctor } from '@/api/endpoints';
import { useAuth } from '@/auth';
import { Chip, Empty, ErrorState, Kpi, PageSkeleton, StatusChip } from '@/components/ui';
import { modeLabel } from '@/components/bookings';
import { fmt, time12, todayYmd } from '@/lib/format';
import { useUrlState } from '@/lib/useUrlState';

const ACTIVE = ['with_doctor', 'in_call'];
const READY = ['checked_in', 'waiting_room'];
const DONE = ['completed', 'no_show', 'cancelled_by_patient', 'cancelled_by_clinic', 'rescheduled', 'payment_failed'];

export function DoctorQueue() {
  const { user } = useAuth();
  const [{ date }, setUrl] = useUrlState({ date: todayYmd() });
  const q = useQuery({ queryKey: ['doctor', 'queue', date], queryFn: () => doctor.queue(date), refetchInterval: 15_000 });
  if (q.isPending) return <PageSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const list = q.data;
  const now = list.find((b) => ACTIVE.includes(b.status)) ?? list.find((b) => READY.includes(b.status));
  const upcoming = list.filter((b) => b !== now && !DONE.includes(b.status));
  const done = list.filter((b) => DONE.includes(b.status));
  const hour = Number(fmt(new Date(), 'H'));
  return (
    <div className="stack-lg">
      <div className="stack-sm">
        <div className="eyebrow">{user?.role === 'dietitian' ? 'Dietitian app' : 'Doctor app'} · {fmt(new Date(), 'EEE d MMM')}</div>
        <div className="row between" style={{ flexWrap: 'wrap' }}>
          <h1>Good {hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}, {user?.name}</h1>
          <label className="row small strong">Day <input className="input sm" type="date" value={date} onChange={(e) => setUrl({ date: e.target.value || todayYmd() })} style={{ width: 160 }} /></label>
        </div>
      </div>
      <div className="grid-3 keep">
        <Kpi label="Today" value={list.filter((b) => !['cancelled_by_patient', 'cancelled_by_clinic', 'rescheduled'].includes(b.status)).length} />
        <Kpi label="Waiting" value={list.filter((b) => READY.includes(b.status)).length} tone="blue" />
        <Kpi label="Done" value={list.filter((b) => b.status === 'completed').length} tone="green" />
      </div>
      {!list.length && <div className="card"><Empty title="No patients booked for this day" icon="☕" /></div>}
      {now && <NowCard b={now} day={date} />}
      {upcoming.length > 0 && (
        <section className="card" aria-label="Up next">
          <div className="eyebrow">Up next</div>
          {upcoming.map((b) => <Row key={b.id} b={b} day={date} />)}
        </section>
      )}
      {done.length > 0 && (
        <section className="card" aria-label="Done">
          <div className="eyebrow">Done and missed</div>
          {done.map((b) => <Row key={b.id} b={b} day={date} />)}
        </section>
      )}
      <div className="note">Running late or unwell? <Link to="/doctor/leave">Add leave</Link>: booked patients are told on WhatsApp and refunded in full.</div>
    </div>
  );
}

function NowCard({ b, day }: { b: Booking; day: string }) {
  const active = ACTIVE.includes(b.status);
  return (
    <section className="card dark" aria-label="Now">
      <div className="eyebrow" style={{ color: 'var(--on-dark-muted)' }}>{active ? 'In consult' : 'Now'} · {time12(b.startsAt)}</div>
      <div className="small strong" style={{ color: 'var(--on-dark-muted)' }}>{modeLabel(b)} · <span style={{ textTransform: 'lowercase' }}>{b.status.replace('_', ' ')}</span></div>
      <h2 style={{ fontSize: 24 }}>{b.patient.name}{b.patient.age ? `, ${b.patient.age}` : ''}</h2>
      <div style={{ fontWeight: 600 }}>{b.followUpOfId ? 'Follow-up · ' : ''}{b.reason ?? 'Consultation'}</div>
      <div className="row-wrap">
        {b.hasConsent ? <Chip tone="ok">Records shared</Chip> : <Chip>No records shared</Chip>}
        {b.visitCount && b.visitCount > 1 ? <Chip tone="info">Visit {b.visitCount}</Chip> : <Chip tone="info">New patient</Chip>}
        {b.tokenNo && <Chip>Token {b.tokenNo}</Chip>}
      </div>
      <Link to={`/doctor/consult/${b.id}?date=${day}`} className="btn primary lg" style={{ alignSelf: 'stretch' }}>{active ? 'Open consult' : 'Start consult'}</Link>
    </section>
  );
}

function Row({ b, day }: { b: Booking; day: string }) {
  return (
    <Link to={`/doctor/consult/${b.id}?date=${day}`} className="list-btn" style={{ flexDirection: 'row', alignItems: 'center', gap: 12, color: 'inherit' }}>
      <span className="strong num nowrap" style={{ width: 76, flexShrink: 0 }}>{time12(b.startsAt)}</span>
      <span className="grow stack-sm" style={{ gap: 0 }}><span className="strong">{b.patient.name}{b.patient.age ? `, ${b.patient.age}` : ''}</span><span className="small muted strong">{b.reason ?? modeLabel(b)}</span></span>
      {b.mode === 'video' && !DONE.includes(b.status) ? <Chip tone="violet">Video</Chip> : <StatusChip status={b.status} />}
    </Link>
  );
}
