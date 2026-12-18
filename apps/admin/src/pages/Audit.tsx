import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery } from '@tanstack/react-query';
import { api } from '@/api/endpoints';
import type { AuditEntry } from '@/api/types';
import { Card, Chip, Empty, ErrorState, PageHeader, TableSkeleton } from '@/ui/basics';
import { fmtDateTime } from '@/lib/time';
import { ROLE_LABEL, isUhRole } from '@/lib/perm';

const ENTITIES = ['booking', 'refund', 'hospital', 'partner_document', 'support_thread', 'settlement', 'diet_video', 'user', 'setting'];
const ACTIONS = ['booking.', 'refund.', 'support.', 'partner.', 'document.', 'settlement.', 'diet_video.', 'user.', 'admin_user.', 'settings.'];

function entityLink(a: AuditEntry) {
  if (a.entity === 'booking') return <Link to={`/bookings/${a.entityId}`}>{a.entityId}</Link>;
  if (a.entity === 'hospital') return <Link to={`/partners/${a.entityId}`}>{a.entityId}</Link>;
  if (a.entity === 'support_thread') return <Link to={`/support?thread=${a.entityId}`}>{a.entityId}</Link>;
  return <span>{a.entityId}</span>;
}
const show = (v: unknown) => (v == null ? '—' : JSON.stringify(v, null, 1));

export function Audit() {
  const [sp, setSp] = useSearchParams();
  const f = { entity: sp.get('entity') ?? '', actor: sp.get('actor') ?? '', action: sp.get('action') ?? '' };
  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }); };
  const q = useInfiniteQuery({
    queryKey: ['audit', f],
    queryFn: ({ pageParam }) => api.audit({ ...f, cursor: pageParam || undefined, limit: 30 }),
    initialPageParam: '',
    getNextPageParam: (p) => p.nextCursor ?? undefined,
  });
  const rows = useMemo(() => q.data?.pages.flatMap((p) => p.items) ?? [], [q.data]);
  const actors = useMemo(() => { const m = new Map<string, string>(); for (const r of rows) m.set(r.actorUserId, r.actorName); if (f.actor && !m.has(f.actor)) m.set(f.actor, f.actor); return [...m]; }, [rows, f.actor]);

  return (
    <>
      <PageHeader title="Audit log" sub="Every admin and staff write, with who did it, when, and why. Read only." />
      <div className="filters">
        <div className="field"><label htmlFor="au-entity">Entity</label>
          <select id="au-entity" className="select" value={f.entity} onChange={(e) => set('entity', e.target.value)}><option value="">All</option>{ENTITIES.map((e) => <option key={e} value={e}>{e.replace(/_/g, ' ')}</option>)}</select></div>
        <div className="field"><label htmlFor="au-action">Action</label>
          <select id="au-action" className="select" value={f.action} onChange={(e) => set('action', e.target.value)}><option value="">All</option>{ACTIONS.map((a) => <option key={a} value={a}>{a.replace('.', '')}</option>)}</select></div>
        <div className="field"><label htmlFor="au-actor">Person</label>
          <select id="au-actor" className="select" value={f.actor} onChange={(e) => set('actor', e.target.value)}><option value="">Anyone</option>{actors.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select></div>
        {(f.entity || f.actor || f.action) && <button className="btn ghost" onClick={() => setSp({}, { replace: true })}>Clear filters</button>}
      </div>
      {q.isPending ? <TableSkeleton cols={6} /> : q.isError ? <Card><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Card> : (
        <>
          <div className="table-wrap">
            <table className="t">
              <caption className="sr-only">Audit log</caption>
              <thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">Action</th><th scope="col">On</th><th scope="col">Reason</th><th scope="col">Change</th></tr></thead>
              <tbody>
                {rows.map((a) => (
                  <tr key={a.id} style={{ verticalAlign: 'top' }}>
                    <td className="nowrap">{fmtDateTime(a.at)}<div className="small muted">{a.ip}</div></td>
                    <th scope="row">{a.actorName}<div className="small muted">{isUhRole(a.actorRole) ? ROLE_LABEL[a.actorRole] : a.actorRole}</div></th>
                    <td><Chip tone="navy">{a.action}</Chip></td>
                    <td className="small">{a.entity.replace(/_/g, ' ')}<div>{entityLink(a)}</div></td>
                    <td style={{ maxWidth: 260 }}>{a.reason ?? <span className="muted">—</span>}</td>
                    <td>
                      <details>
                        <summary className="link-btn" style={{ cursor: 'pointer' }}>Before and after</summary>
                        <div className="row" style={{ alignItems: 'flex-start', marginTop: 6 }}><pre className="json">{show(a.before)}</pre><span aria-hidden="true">→</span><pre className="json">{show(a.after)}</pre></div>
                      </details>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length === 0 && <Empty title="No entries match" />}
          </div>
          {q.hasNextPage && <div className="row" style={{ justifyContent: 'center' }}><button className="btn" onClick={() => void q.fetchNextPage()} disabled={q.isFetchingNextPage}>{q.isFetchingNextPage ? 'Loading…' : 'Load older entries'}</button></div>}
        </>
      )}
    </>
  );
}
