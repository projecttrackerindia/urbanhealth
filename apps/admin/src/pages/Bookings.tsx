import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { createColumnHelper, flexRender, getCoreRowModel, useReactTable } from '@tanstack/react-table';
import { BOOKING_STATUSES, BOOKING_TYPES, rupees, type BookingStatus, type BookingType } from '@uh/shared';
import { api } from '@/api/endpoints';
import type { BookingFilters, BookingRow } from '@/api/types';
import { Card, Empty, ErrorState, PageHeader, Skeleton, StatusChip, TableSkeleton } from '@/ui/basics';
import type { LiveSnapshot } from '@/api/types';
import { MODE_LABEL, TYPE_LABEL, statusLabel } from '@/lib/booking';
import { fmtDate, fmtTime, istDate } from '@/lib/time';
import { downloadText } from '@/lib/csv';
import { useAuth } from '@/auth/AuthContext';
import { useToast } from '@/ui/toast';
import { errorMessage } from '@/api/client';

const PAGE = 25;
const col = createColumnHelper<BookingRow>();

export function paymentText(b: Pick<BookingRow, 'payMode' | 'paymentStatus' | 'paymentMethod'>) {
  if (b.payMode === 'at_clinic') return 'Pay at clinic';
  switch (b.paymentStatus) {
    case 'captured': return `Paid · ${b.paymentMethod ?? 'online'}`;
    case 'refunded': return 'Refunded';
    case 'partially_refunded': return 'Part refunded';
    case 'failed': return 'Failed';
    case 'created': return 'Waiting';
    case 'authorized': return 'Authorised';
    default: return 'Online';
  }
}

export function useHospitalOptions() {
  const { can } = useAuth();
  const q = useQuery({ queryKey: ['partners', 'options'], queryFn: () => api.partners.list({}), enabled: can('partners.view'), staleTime: 300_000 });
  return (q.data?.items ?? []).filter((h) => h.status !== 'draft').map((h) => ({ id: h.id, name: h.name }));
}

export function Bookings() {
  const { can } = useAuth();
  const toast = useToast();
  const [sp, setSp] = useSearchParams();
  const filters: BookingFilters = {
    q: sp.get('q') ?? '', hospital: sp.get('hospital') ?? '', type: (sp.get('type') ?? '') as BookingType | '',
    status: (sp.get('status') ?? '') as BookingStatus | '', date: sp.get('date') ?? '', cursor: sp.get('cursor') ?? undefined, limit: PAGE,
  };
  const [qText, setQText] = useState(filters.q ?? '');
  const [prev, setPrev] = useState<string[]>([]);
  const [exporting, setExporting] = useState(false);
  const hospitals = useHospitalOptions();

  const setFilter = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v); else n.delete(k);
    n.delete('cursor');
    setPrev([]);
    setSp(n, { replace: true });
  };
  // debounce search → URL
  useEffect(() => {
    const t = setTimeout(() => { if ((sp.get('q') ?? '') !== qText.trim()) setFilter('q', qText.trim()); }, 300);
    return () => clearTimeout(t);
  }, [qText]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setQText(sp.get('q') ?? ''); }, [sp]);

  const q = useQuery({ queryKey: ['bookings', filters], queryFn: () => api.bookings.list(filters), placeholderData: keepPreviousData });
  const live = useQuery({ queryKey: ['live'], queryFn: api.live, refetchInterval: 30_000 });
  const hospOpts = hospitals.length ? hospitals : [...new Map((q.data?.items ?? []).map((b) => [b.hospitalId, { id: b.hospitalId, name: b.hospitalName }])).values()];

  const columns = useMemo(() => [
    col.accessor('code', { header: 'ID', cell: (c) => <Link to={`/bookings/${c.row.original.id}`} style={{ fontWeight: 800, textDecoration: 'none', color: 'inherit' }}>{c.getValue()}</Link> }),
    col.accessor('patientName', { header: 'Patient', cell: (c) => <div><div style={{ fontWeight: 700 }}>{c.getValue()}</div><div className="small muted nowrap">{c.row.original.customerPhone.replace(/^\+91(\d{5})(\d{5})$/, '+91 $1 $2')}</div></div> }),
    col.accessor('hospitalName', { header: 'Hospital' }),
    col.display({ id: 'what', header: 'Doctor or test', cell: (c) => { const b = c.row.original; return <span>{b.providerName ?? b.labTestNames.join(', ')} <span className="muted">· {MODE_LABEL[b.mode]}</span></span>; } }),
    col.accessor('startsAt', { header: 'Time', cell: (c) => <span className="nowrap num">{fmtTime(c.getValue())}<span className="muted small"> {istDate(c.getValue()) === istDate() ? 'today' : fmtDate(c.getValue())}</span></span> }),
    col.display({ id: 'pay', header: 'Payment', cell: (c) => <span className="nowrap">{paymentText(c.row.original)}<div className="small muted num">{rupees(c.row.original.totalPaise)}</div></span> }),
    col.accessor('status', { header: 'Status', cell: (c) => <StatusChip status={c.getValue()} /> }),
    col.display({ id: 'open', header: () => <span className="sr-only">Open</span>, cell: (c) => <Link to={`/bookings/${c.row.original.id}`} aria-label={`Open booking ${c.row.original.code}`}>Open</Link> }),
  ], []);
  const table = useReactTable({ data: q.data?.items ?? [], columns, getCoreRowModel: getCoreRowModel() });

  async function exportCsv() {
    setExporting(true);
    try {
      const text = await api.bookings.exportCsv(filters);
      downloadText(`bookings-${filters.date || 'all'}-${istDate()}.csv`, text);
      toast.success('CSV downloaded');
    } catch (e) { toast.error(errorMessage(e)); } finally { setExporting(false); }
  }

  const goNext = () => { if (!q.data?.nextCursor) return; setPrev((p) => [...p, filters.cursor ?? '']); const n = new URLSearchParams(sp); n.set('cursor', q.data.nextCursor); setSp(n); };
  const goPrev = () => { const p = [...prev]; const c = p.pop(); setPrev(p); const n = new URLSearchParams(sp); if (c) n.set('cursor', c); else n.delete('cursor'); setSp(n); };
  const hasFilters = !!(filters.q || filters.hospital || filters.type || filters.status || filters.date);
  const pageStart = prev.length * PAGE;

  return (
    <>
      <PageHeader
        title="Bookings"
        sub={<>{filters.hospital ? hospOpts.find((h) => h.id === filters.hospital)?.name ?? 'One hospital' : 'All hospitals'} · {filters.date ? (filters.date === istDate() ? 'today' : fmtDate(filters.date)) : 'all dates'}{q.data?.total != null && <> · {q.data.total} bookings</>}</>}
        actions={can('bookings.export') && <button className="btn" onClick={exportCsv} disabled={exporting || !q.data?.items.length}>{exporting ? 'Exporting…' : 'Export CSV'}</button>}
      />
      <TodayTiles live={live.data} loading={live.isPending} />
      <div className="filters" role="search">
        <div className="field">
          <label htmlFor="f-date">Date</label>
          <div className="row" style={{ gap: 6 }}>
            <input id="f-date" type="date" className="input" value={filters.date} onChange={(e) => setFilter('date', e.target.value)} />
            <button className="btn sm" type="button" onClick={() => setFilter('date', filters.date === istDate() ? '' : istDate())} aria-pressed={filters.date === istDate()}>{filters.date === istDate() ? 'All dates' : 'Today'}</button>
          </div>
        </div>
        <div className="field">
          <label htmlFor="f-hosp">Hospital</label>
          <select id="f-hosp" className="select" value={filters.hospital} onChange={(e) => setFilter('hospital', e.target.value)}>
            <option value="">All hospitals</option>
            {hospOpts.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-type">Type</label>
          <select id="f-type" className="select" value={filters.type} onChange={(e) => setFilter('type', e.target.value)}>
            <option value="">All types</option>
            {BOOKING_TYPES.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-status">Status</label>
          <select id="f-status" className="select" value={filters.status} onChange={(e) => setFilter('status', e.target.value)}>
            <option value="">All statuses</option>
            {BOOKING_STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
          </select>
        </div>
        <div className="field grow">
          <label htmlFor="f-q">Search</label>
          <input id="f-q" type="search" className="input" placeholder="Booking ID, patient or phone" value={qText} onChange={(e) => setQText(e.target.value)} />
        </div>
        {hasFilters && <button className="btn ghost" onClick={() => { setPrev([]); setQText(''); setSp(new URLSearchParams(), { replace: true }); }}>Clear filters</button>}
      </div>

      {q.isPending ? <TableSkeleton cols={8} /> : q.isError ? <Card><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Card> : (
        <>
          <div className="table-wrap" aria-busy={q.isFetching}>
            <table className="t">
              <caption className="sr-only">Bookings</caption>
              <thead>{table.getHeaderGroups().map((hg) => <tr key={hg.id}>{hg.headers.map((h) => <th key={h.id} scope="col">{flexRender(h.column.columnDef.header, h.getContext())}</th>)}</tr>)}</thead>
              <tbody>
                {table.getRowModel().rows.map((r) => (
                  <tr key={r.id}>{r.getVisibleCells().map((c, i) => i === 0 ? <th key={c.id} scope="row">{flexRender(c.column.columnDef.cell, c.getContext())}</th> : <td key={c.id}>{flexRender(c.column.columnDef.cell, c.getContext())}</td>)}</tr>
                ))}
              </tbody>
            </table>
            {q.data.items.length === 0 && <Empty title="No bookings match" body={hasFilters ? 'Try another date, status or search.' : 'Bookings will appear here as customers book.'} />}
          </div>
          {(q.data.nextCursor || prev.length > 0) && (
            <div className="pager">
              <span>Showing {pageStart + 1}–{pageStart + q.data.items.length}{q.data.total != null && ` of ${q.data.total}`}</span>
              <div className="row">
                <button className="btn sm" onClick={goPrev} disabled={!prev.length}>Previous page</button>
                <button className="btn sm" onClick={goNext} disabled={!q.data.nextCursor}>Next page</button>
              </div>
            </div>
          )}
        </>
      )}
    </>
  );
}

/** Today's no-shows and cancellations, as in the AdminBookings mockup. */
export function TodayTiles({ live, loading }: { live?: LiveSnapshot; loading: boolean }) {
  const c = live?.counts;
  const pct = c && c.today ? `${((c.noShowToday / c.today) * 100).toFixed(1)}% of bookings` : '0% of bookings';
  const byP = c?.cancelledByPatientToday ?? 0, byC = c?.cancelledByClinicToday ?? 0;
  return (
    <div className="grid-3" role="region" aria-label="Today" aria-busy={loading}>
      <div className="stat">
        <div className="label">No-shows today</div>
        {c ? <><div className="value">{c.noShowToday}</div><div className="foot">{pct}</div></> : <Skeleton h={28} w="40%" />}
      </div>
      <div className="stat">
        <div className="label">Cancelled today</div>
        {c ? <><div className="value">{c.cancelledToday}</div><div className="foot">{byP} by {byP === 1 ? 'patient' : 'patients'} · {byC} by {byC === 1 ? 'clinic' : 'clinics'}</div></> : <Skeleton h={28} w="40%" />}
      </div>
      <div className="stat warn">
        <div className="label">Clinic cancellations</div>
        <div className="foot" style={{ marginTop: 6, fontSize: 13, lineHeight: 1.5 }}>Patients are refunded in full and offered the next free slot. Three in a week puts the clinic under review.</div>
      </div>
    </div>
  );
}
