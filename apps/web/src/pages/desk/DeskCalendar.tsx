import { useQuery } from '@tanstack/react-query';
import { desk } from '@/api/endpoints';
import type { Booking, ScheduleBlock } from '@/api/types';
import { BookingDrawer } from '@/components/BookingDrawer';
import { modeLabel } from '@/components/bookings';
import { Button, Empty, ErrorState, Field, Input, PageHeader, Segmented, Select, SkeletonRows, StatusChip } from '@/components/ui';
import { fmt, istToUtc, istWeekday, shiftYmd, time, todayYmd, ymd } from '@/lib/format';
import { useUrlState } from '@/lib/useUrlState';
import { useState } from 'react';

const LIVE = (b: Booking) => !['cancelled_by_patient', 'cancelled_by_clinic', 'rescheduled'].includes(b.status);
const hours = (blocks: ScheduleBlock[], wd: number) => blocks.filter((b) => b.weekday === wd).sort((a, b) => a.start.localeCompare(b.start)).map((b) => `${b.mode === 'clinic' ? 'Clinic' : 'Video'} ${b.start}–${b.end}`).join(' · ');
const mondayOf = (day: string) => shiftYmd(day, -((istWeekday(istToUtc(day, '12:00')) + 6) % 7));

/** Day view (a column per doctor) or week view (a column per day) of bookings, from GET /desk/calendar. */
export function DeskCalendar() {
  const [f, setF] = useUrlState({ view: 'day', date: todayYmd(), doc: '' });
  const [open, setOpen] = useState<Booking | null>(null);
  const from = f.view === 'week' ? mondayOf(f.date) : f.date;
  const to = f.view === 'week' ? shiftYmd(from, 6) : f.date;
  const providers = useQuery({ queryKey: ['desk', 'providers'], queryFn: () => desk.queue({ date: todayYmd() }).then((r) => r.providers), staleTime: 300_000 });
  const q = useQuery({ queryKey: ['desk', 'calendar', from, to, f.doc], queryFn: () => desk.calendar({ from, to, providerId: f.doc || undefined }), placeholderData: (p) => p });
  const step = f.view === 'week' ? 7 : 1;
  const days = Array.from({ length: f.view === 'week' ? 7 : 1 }, (_, i) => shiftYmd(from, i));
  const docs = (providers.data ?? []).filter((p) => !f.doc || p.id === f.doc);
  const card = (b: Booking, showDoc: boolean) => (
    <button key={b.id} className="queue-card list-btn" style={{ gap: 4, padding: 10, opacity: LIVE(b) ? 1 : 0.6 }} onClick={() => setOpen(b)} aria-label={`${time(b.startsAt)} ${b.patient.name}`}>
      <span className="top"><span className="num">{time(b.startsAt)}</span>{b.tokenNo ? <span className="token" style={{ height: 22, minWidth: 26, fontSize: 12 }}>{b.tokenNo}</span> : null}</span>
      <span className="strong">{b.patient.name}</span>
      <span className="small muted strong">{showDoc ? `${b.providerName} · ` : ''}{modeLabel(b)}</span>
      <StatusChip status={b.status} />
    </button>
  );
  return (
    <div className="stack-lg">
      <PageHeader title="Calendar" sub={f.view === 'week' ? `${fmt(istToUtc(from, '12:00'), 'd MMM')} – ${fmt(istToUtc(to, '12:00'), 'd MMM yyyy')}` : fmt(istToUtc(from, '12:00'), 'EEEE d MMMM')}
        actions={<>
          <Segmented label="View" value={f.view as 'day' | 'week'} onChange={(v) => setF({ view: v })} options={[{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }]} />
          <Button size="sm" variant="ghost" onClick={() => setF({ date: shiftYmd(f.date, -step) })} aria-label={`Previous ${f.view}`}>‹</Button>
          <Button size="sm" variant="ghost" onClick={() => setF({ date: todayYmd() })}>Today</Button>
          <Button size="sm" variant="ghost" onClick={() => setF({ date: shiftYmd(f.date, step) })} aria-label={`Next ${f.view}`}>›</Button>
          <Field label="Date" srLabel>{(id) => <Input id={id} type="date" className="sm" value={f.date} onChange={(e) => setF({ date: e.target.value || todayYmd() })} style={{ width: 160, background: '#fff', boxShadow: 'none' }} />}</Field>
          <Field label="Doctor" srLabel>{(id) => <Select id={id} className="sm" value={f.doc} onChange={(e) => setF({ doc: e.target.value })} style={{ width: 'auto', background: '#fff', boxShadow: 'none' }}><option value="">All doctors</option>{providers.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>}</Field>
        </>} />
      {q.isPending || providers.isPending ? <SkeletonRows rows={6} h={70} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : f.view === 'day' ? (
        !docs.length ? <div className="card"><Empty title="No doctors" /></div> : (
          <div className="board" style={{ gridTemplateColumns: `repeat(${Math.max(1, docs.length)}, minmax(200px, 1fr))` }} aria-label="Day view">
            {docs.map((p) => {
              const items = q.data.bookings.filter((b) => b.providerId === p.id && ymd(b.startsAt) === from);
              const h = hours(q.data.schedules.find((s) => s.providerId === p.id)?.blocks ?? [], istWeekday(istToUtc(from, '12:00')));
              return (
                <section key={p.id} className="queue-col" aria-label={p.name}>
                  <div className="stack-sm" style={{ gap: 2 }}><h2 style={{ fontSize: 15 }}>{p.name}</h2><span className="small muted strong">{h || 'Off'}</span></div>
                  {!items.length ? <div className="small muted strong">No bookings</div> : items.map((b) => card(b, false))}
                </section>
              );
            })}
          </div>
        )
      ) : (
        <div className="board" style={{ gridTemplateColumns: 'repeat(7, minmax(150px, 1fr))' }} aria-label="Week view">
          {days.map((d) => {
            const items = q.data.bookings.filter((b) => ymd(b.startsAt) === d);
            const wd = istWeekday(istToUtc(d, '12:00'));
            const one = f.doc ? hours(q.data.schedules.find((s) => s.providerId === f.doc)?.blocks ?? [], wd) : '';
            return (
              <section key={d} className="queue-col" aria-label={fmt(istToUtc(d, '12:00'), 'EEEE d MMM')} style={d === todayYmd() ? { boxShadow: 'inset 0 0 0 2px var(--primary)' } : undefined}>
                <div className="row between"><h2 className="eyebrow">{fmt(istToUtc(d, '12:00'), 'EEE d')}</h2><span className="chip">{items.filter(LIVE).length}</span></div>
                {f.doc && <span className="small muted strong">{one || 'Off'}</span>}
                {!items.length ? <div className="small muted strong">—</div> : items.map((b) => card(b, !f.doc))}
              </section>
            );
          })}
        </div>
      )}
      <BookingDrawer booking={open} onClose={() => setOpen(null)} />
    </div>
  );
}
