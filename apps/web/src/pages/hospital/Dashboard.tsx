import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { hospital } from '@/api/endpoints';
import { Card, Chip, Kpi, PageHeader, PageSkeleton, ErrorState, type Tone } from '@/components/ui';
import { DataTable, type ColumnDef } from '@/components/DataTable';
import type { HospitalDashboard as D } from '@/api/types';
import { date, longDay, money } from '@/lib/format';
import { S } from '@/strings';

type Row = D['doctorsToday'][number];
const TONE: Record<Row['status'], Tone> = { on_duty: 'ok', video_only: 'info', on_leave: 'warn', off: 'neutral' };
const cols: ColumnDef<Row, any>[] = [
  { header: 'Doctor', accessorKey: 'name', enableSorting: true },
  { header: 'Speciality', accessorKey: 'specialty', enableSorting: true },
  { header: 'Slots', accessorKey: 'slots', enableSorting: true, meta: { right: true }, cell: (c) => <span className="num">{c.getValue()}</span> },
  { header: 'Booked', accessorKey: 'booked', enableSorting: true, meta: { right: true }, cell: (c) => <span className="num">{c.getValue()}</span> },
  { header: 'Status', accessorKey: 'status', cell: (c) => <Chip tone={TONE[c.getValue() as Row['status']]}>{S.status[c.getValue() as Row['status']]}</Chip> },
];

export function HospitalDashboard() {
  const q = useQuery({ queryKey: ['hospital', 'dashboard'], queryFn: hospital.dashboard, refetchInterval: 30_000 });
  if (q.isPending) return <PageSkeleton />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  const notLive = d.hospital.status !== 'live';
  return (
    <div className="stack-lg">
      <PageHeader title={d.hospital.name} sub={`${longDay(new Date())} · ${d.hospital.branchCount ?? 1} branch${(d.hospital.branchCount ?? 1) > 1 ? 'es' : ''}`}
        actions={<Link to="/hospital/doctors?new=1" className="btn primary">+ Add doctor</Link>} />
      {notLive && (
        <div className="card warn" role="status">
          <div className="row between" style={{ flexWrap: 'wrap' }}>
            <div className="stack-sm" style={{ gap: 2 }}>
              <h2>{d.hospital.status === 'in_review' ? 'Your application is in review' : d.hospital.status === 'paused' ? 'Bookings are paused' : 'Finish onboarding to go live'}</h2>
              <div className="muted" style={{ fontWeight: 600 }}>{d.hospital.status === 'in_review' ? 'Our partner team usually replies within 2 working days.' : 'Patients cannot book you until every step is done and verified.'}</div>
            </div>
            <Link to="/hospital/onboarding" className="btn dark">Open onboarding</Link>
          </div>
        </div>
      )}
      <div className="grid-4">
        <Kpi label="Bookings today" value={d.bookingsToday} />
        <Kpi label="Checked in" value={d.checkedIn} tone="blue" />
        <Kpi label="No-shows" value={d.noShows} tone={d.noShows ? 'warn' : undefined} />
        <Kpi label="Revenue this week" value={money(d.revenueWeekPaise)} tone="green" />
      </div>
      <div className="split">
        <Card title="Doctors today" action={<Link to="/hospital/schedule" className="small strong">Schedules ›</Link>}>
          <DataTable plain caption="Doctors today" data={d.doctorsToday} columns={cols} rowKey={(r) => r.providerId} empty={<span className="muted">No doctors yet.</span>} />
        </Card>
        <div className="stack">
          <Card title="Lab collections today">
            <div className="kv"><span>Home visits booked</span><span className="num">{d.lab.homeVisits}</span></div>
            <div className="kv"><span>Collected</span><span className="num">{d.lab.collected}</span></div>
            <div className="kv"><span>Reports due today</span><span className="num">{d.lab.reportsDue}</span></div>
            <Link to="/lab" className="strong small">Open lab view ›</Link>
          </Card>
          <Card title="Next payout" className="dark">
            {d.nextPayout ? (<>
              <div style={{ fontSize: 30, fontWeight: 800, letterSpacing: -0.8 }} className="num">{money(d.nextPayout.amountPaise)}</div>
              <div className="muted small" style={{ fontWeight: 600 }}>{date(d.nextPayout.date)} · after commission and tax</div>
            </>) : <div className="muted">No payout scheduled yet.</div>}
            <Link to="/hospital/payouts" className="btn" style={{ alignSelf: 'flex-start' }}>View statement</Link>
          </Card>
        </div>
      </div>
    </div>
  );
}
