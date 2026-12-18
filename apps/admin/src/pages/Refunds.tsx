import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { rupees } from '@uh/shared';
import { api } from '@/api/endpoints';
import { Card, Chip, Empty, ErrorState, PageHeader, TableSkeleton } from '@/ui/basics';
import { fmtDateTime } from '@/lib/time';
import { ROLE_LABEL, isUhRole, refundCapPaise } from '@/lib/perm';
import { useAuth } from '@/auth/AuthContext';

const TABS = [{ id: '', label: 'All' }, { id: 'pending', label: 'Pending' }, { id: 'processed', label: 'Processed' }, { id: 'failed', label: 'Failed' }];

export function Refunds() {
  const { user } = useAuth();
  const [sp, setSp] = useSearchParams();
  const status = sp.get('status') ?? '';
  const [text, setText] = useState(sp.get('q') ?? '');
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors[cursors.length - 1];
  const q = useQuery({ queryKey: ['refunds', status, sp.get('q') ?? '', cursor], queryFn: () => api.refunds.list({ status: status || undefined, q: sp.get('q') || undefined, cursor, limit: 25 }), placeholderData: keepPreviousData });
  const cap = refundCapPaise(user?.role);
  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setCursors([]); setSp(n, { replace: true }); };

  return (
    <>
      <PageHeader title="Refunds" sub={<>All refunds to customers. Issue a refund from a booking or a support chat. {Number.isFinite(cap) ? cap > 0 ? `Your limit is ${rupees(cap)} per refund.` : 'Your role cannot issue refunds.' : 'Your role has no refund limit.'}</>} />
      <div className="filters">
        <div className="tabs" role="tablist" aria-label="Refund status">
          {TABS.map((t) => <button key={t.id} role="tab" className="tab" aria-selected={status === t.id} onClick={() => set('status', t.id)}>{t.label}</button>)}
        </div>
        <form className="field grow" role="search" onSubmit={(e) => { e.preventDefault(); set('q', text.trim()); }}>
          <label htmlFor="rf-q" className="sr-only">Search refunds</label>
          <input id="rf-q" type="search" className="input" placeholder="Booking ID, patient or UTR, then Enter" value={text} onChange={(e) => setText(e.target.value)} onBlur={() => set('q', text.trim())} />
        </form>
      </div>
      {q.isPending ? <TableSkeleton cols={8} /> : q.isError ? <Card><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Card> : (
        <>
          <div className="table-wrap">
            <table className="t">
              <caption className="sr-only">Refunds</caption>
              <thead><tr><th scope="col">When</th><th scope="col">Booking</th><th scope="col">Patient</th><th scope="col">Hospital</th><th scope="col">Reason</th><th scope="col">By</th><th scope="col">Status</th><th scope="col" className="num">Amount</th></tr></thead>
              <tbody>
                {q.data.items.map((r) => (
                  <tr key={r.id}>
                    <td className="nowrap">{fmtDateTime(r.createdAt)}</td>
                    <th scope="row"><Link to={`/bookings/${r.bookingId}`}>{r.bookingCode}</Link></th>
                    <td>{r.patientName || '—'}</td><td>{r.hospitalName || '—'}</td><td style={{ maxWidth: 280 }}>{r.reason}</td>
                    <td className="nowrap">{r.initiatedBy.name}{isUhRole(r.initiatedBy.role) && r.initiatedBy.name !== ROLE_LABEL[r.initiatedBy.role] && <div className="small muted">{ROLE_LABEL[r.initiatedBy.role]}</div>}</td>
                    <td><Chip tone={r.status === 'processed' ? 'green' : r.status === 'failed' ? 'red' : 'orange'}>{r.status}</Chip>{r.utr && <div className="small muted nowrap">UTR {r.utr}</div>}</td>
                    <td className="num" style={{ fontWeight: 800 }}>{rupees(r.amountPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {q.data.items.length === 0 && <Empty title="No refunds match" />}
          </div>
          {(q.data.nextCursor || cursors.length > 0) && (
            <div className="pager">
              <span>{q.data.total} refunds</span>
              <div className="row">
                <button className="btn sm" disabled={!cursors.length} onClick={() => setCursors((c) => c.slice(0, -1))}>Previous page</button>
                <button className="btn sm" disabled={!q.data.nextCursor} onClick={() => setCursors((c) => [...c, q.data.nextCursor!])}>Next page</button>
              </div>
            </div>
          )}
        </>
      )}
    </>
  );
}
