import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { rupees } from '@uh/shared';
import { api } from '@/api/endpoints';
import type { SupportThreadRow, ThreadStatus } from '@/api/types';
import { Card, CardSkeleton, Chip, Empty, ErrorState, PageHeader, Skeleton, StatusChip } from '@/ui/basics';
import { ConfirmDialog } from '@/ui/dialog';
import { RefundDialog } from '@/ui/actions';
import { useToast } from '@/ui/toast';
import { useAuth } from '@/auth/AuthContext';
import { clock, fmtDateTime, fmtTime, ago } from '@/lib/time';
import { errorMessage } from '@/api/client';

type Tab = ThreadStatus | 'mine';
const TABS: { id: Tab; label: string }[] = [
  { id: 'waiting_human', label: 'Waiting for a person' },
  { id: 'with_human', label: 'With an agent' },
  { id: 'mine', label: 'Mine' },
  { id: 'bot', label: 'Bot handling' },
  { id: 'resolved', label: 'Resolved' },
];
const PRIO_TONE = { urgent: 'red', high: 'orange', normal: 'navy', low: 'grey' } as const;

function useNow(ms = 1000) {
  const [n, setN] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setN(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return n;
}

export function SlaTimer({ due, now }: { due: string | null; now: number }) {
  if (!due) return null;
  const left = new Date(due).getTime() - now;
  const cls = left < 0 ? 'late' : left < 5 * 60_000 ? 'soon' : 'ok';
  return <span className={`sla ${cls}`} title={`Reply due by ${fmtTime(due)}`}>{left < 0 ? `Overdue ${clock(left)}` : `Due in ${clock(left)}`}</span>;
}

export function Support() {
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get('status') as Tab) || 'waiting_human';
  const selected = sp.get('thread');
  const [search, setSearch] = useState('');
  const now = useNow();
  const list = useQuery({ queryKey: ['support', 'list', tab, search], queryFn: () => api.support.list({ status: tab, q: search || undefined }), refetchInterval: 20_000 });

  const select = (id: string) => { const n = new URLSearchParams(sp); n.set('thread', id); setSp(n, { replace: true }); };
  const setTab = (t: Tab) => { const n = new URLSearchParams(sp); n.set('status', t); n.delete('thread'); setSp(n, { replace: true }); };
  useEffect(() => {
    if (!selected && list.data?.items.length) select(list.data.items[0].id);
  }, [list.data, selected]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <PageHeader title="Support inbox" sub="Chats the Claude support agent handed to a person. First reply within 15 minutes; follow-ups within 30." />
      <div className="tabs" role="tablist" aria-label="Queues">
        {TABS.map((t) => (
          <button key={t.id} role="tab" className="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}>
            {t.label}{list.data && <span className="count">{list.data.counts[t.id] ?? 0}</span>}
          </button>
        ))}
      </div>
      <div className="inbox">
        <div className="col" style={{ minWidth: 0 }}>
          <label className="sr-only" htmlFor="sup-q">Search chats</label>
          <input id="sup-q" type="search" className="input" placeholder="Name, booking ID or topic" value={search} onChange={(e) => setSearch(e.target.value)} />
          {list.isPending ? <div className="col">{Array.from({ length: 5 }, (_, i) => <div key={i} className="thread-item"><Skeleton h={14} w="60%" /><Skeleton h={12} /></div>)}</div>
            : list.isError ? <Card><ErrorState error={list.error} onRetry={() => void list.refetch()} /></Card>
              : list.data.items.length === 0 ? <Card><Empty title="Queue is clear" body={tab === 'waiting_human' ? 'No one is waiting for a person right now.' : 'Nothing here.'} /></Card>
                : (
                  <div className="thread-list" role="list" aria-label="Conversations">
                    {list.data.items.map((t) => <ThreadItem key={t.id} t={t} now={now} active={t.id === selected} onClick={() => select(t.id)} />)}
                  </div>
                )}
        </div>
        {selected ? <ThreadPane id={selected} now={now} /> : <Card><Empty title="Pick a conversation" body="Choose a chat from the list to read the bot transcript and reply." /></Card>}
      </div>
    </>
  );
}

function ThreadItem({ t, now, active, onClick }: { t: SupportThreadRow; now: number; active: boolean; onClick: () => void }) {
  return (
    <button role="listitem" className="thread-item" aria-current={active} onClick={onClick}>
      <div className="t1"><span>{t.userName}{t.bookingCode && <span className="muted"> · {t.bookingCode}</span>}</span><SlaTimer due={t.slaDueAt} now={now} /></div>
      <div className="t2" style={{ color: 'var(--navy)', fontWeight: 700 }}>{t.subject}</div>
      <div className="t2">{t.lastMessage}</div>
      <div className="row" style={{ gap: 6 }}>
        <Chip tone={PRIO_TONE[t.priority]}>{t.priority}</Chip>
        {t.assignedToName && <Chip tone="blue">{t.assignedToName}</Chip>}
        <span className="small muted" style={{ marginLeft: 'auto' }}>{ago(t.lastMessageAt, new Date(now))}</span>
      </div>
    </button>
  );
}

function ThreadPane({ id, now }: { id: string; now: number }) {
  const { user, can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['thread', id], queryFn: () => api.support.get(id), refetchInterval: 15_000 });
  const [reply, setReply] = useState('');
  const [resolveOpen, setResolveOpen] = useState(false);
  const [refundOpen, setRefundOpen] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => { endRef.current?.scrollIntoView?.({ block: 'nearest' }); }, [q.data?.messages.length]);
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['thread', id] }); void qc.invalidateQueries({ queryKey: ['support'] }); void qc.invalidateQueries({ queryKey: ['live'] }); };
  const assign = useMutation({ mutationFn: () => api.support.assign(id), onSuccess: (d) => { qc.setQueryData(['thread', id], d); refresh(); toast.success('Assigned to you'); }, onError: (e) => toast.error(errorMessage(e)) });
  const send = useMutation({ mutationFn: (body: string) => api.support.reply(id, body), onSuccess: () => { setReply(''); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });

  if (q.isPending) return <CardSkeleton lines={10} />;
  if (q.isError) return <Card><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Card>;
  const { thread: t, messages, botSummary, booking } = q.data;
  const resolved = t.status === 'resolved';
  const mine = t.assignedTo === user?.id;
  const lockedToOther = !!t.assignedTo && !mine && user?.role !== 'uh_super';

  return (
    <section className="card" aria-label={`Conversation with ${t.userName}`}>
      <div className="card-head" style={{ alignItems: 'flex-start' }}>
        <div>
          <h2>{t.userName}{booking && <> · {booking.code}</>}</h2>
          <div className="small muted">{t.userPhone} · opened {fmtDateTime(t.createdAt)}{t.assignedTo && <> · with {t.assignedTo === user?.id ? 'you' : t.assignedToName ?? 'another agent'}</>}</div>
          <div className="row" style={{ marginTop: 6, gap: 6 }}>
            <Chip tone={resolved ? 'green' : t.status === 'waiting_human' ? 'orange' : t.status === 'bot' ? 'purple' : 'blue'}>{TABS.find((x) => x.id === t.status)?.label}</Chip>
            <Chip tone={PRIO_TONE[t.priority]}>{t.priority}</Chip>
            <SlaTimer due={t.slaDueAt} now={now} />
          </div>
        </div>
        <div className="row wrap" style={{ justifyContent: 'flex-end' }}>
          {booking && <Link className="btn sm" to={`/bookings/${booking.id}`}>Open booking</Link>}
          {can('support.act') && !resolved && !mine && <button className="btn sm dark" onClick={() => assign.mutate()} disabled={assign.isPending}>{t.assignedTo ? 'Take over' : 'Assign to me'}</button>}
          {can('refunds.create') && booking && <button className="btn sm" onClick={() => setRefundOpen(true)} disabled={booking.refundablePaise <= 0} title={booking.refundablePaise <= 0 ? 'Nothing left to refund' : undefined}>Refund</button>}
          {can('support.act') && !resolved && <button className="btn sm primary" onClick={() => setResolveOpen(true)}>Resolve</button>}
        </div>
      </div>

      {booking && (
        <div className="callout row wrap" style={{ gap: 14 }}>
          <StatusChip status={booking.status} />
          <span>{booking.hospitalName}{booking.providerName && ` · ${booking.providerName}`}</span>
          <span className="muted">{fmtDateTime(booking.startsAt)}</span>
          <span style={{ marginLeft: 'auto' }}>Paid {rupees(booking.totalPaise)} · left to refund <b>{rupees(booking.refundablePaise)}</b></span>
        </div>
      )}

      {botSummary && (
        <section aria-label="Agent summary" style={{ padding: 16, borderRadius: 20, background: 'radial-gradient(120% 120% at 100% 0%, #2A4FC9 0%, #0B1B4D 55%, #070F2E 100%)', color: '#fff', display: 'flex', flexDirection: 'column', gap: 6 }}>
          <h3 style={{ fontSize: 11, fontWeight: 800, letterSpacing: 1, color: '#9FB3EA' }}>AGENT SUMMARY · CLAUDE SUPPORT AGENT</h3>
          <div style={{ fontSize: 14, lineHeight: 1.55, fontWeight: 600 }}>{botSummary.summary}</div>
          {botSummary.handoffReason && <div className="small" style={{ color: '#C9D6F7' }}>Why handed over: {botSummary.handoffReason}{botSummary.confidence != null && ` · bot confidence ${Math.round(botSummary.confidence * 100)}%`}</div>}
        </section>
      )}

      <div className="bubbles" aria-live="polite">
        {messages.map((m) => (
          <div key={m.id} className={`bubble ${m.from}`}>
            {m.from !== 'system' && <div className="who">{m.from === 'bot' ? 'Claude agent' : m.authorName} · {fmtTime(m.at)}</div>}
            {m.from === 'system' ? `${m.body} · ${fmtTime(m.at)}` : m.body}
          </div>
        ))}
        <div ref={endRef} />
      </div>

      {can('support.act') && !resolved && (
        <form className="col" onSubmit={(e) => { e.preventDefault(); if (reply.trim()) send.mutate(reply.trim()); }}>
          <label htmlFor="reply" className="label">Reply to {t.userName.split(' ')[0]}</label>
          <textarea id="reply" className="textarea" placeholder={lockedToOther ? `Assigned to ${t.assignedToName ?? 'another agent'}. Take over to reply.` : 'Write a reply. No medical advice; send clinical questions to the doctor.'} value={reply}
            disabled={lockedToOther} onChange={(e) => setReply(e.target.value)} onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && reply.trim()) send.mutate(reply.trim()); }} maxLength={2000} />
          <div className="row"><span className="note">Ctrl + Enter to send · the customer sees this in the app and on WhatsApp</span><span className="spacer" />
            <button className="btn primary" type="submit" disabled={!reply.trim() || send.isPending || lockedToOther}>{send.isPending ? 'Sending…' : 'Send reply'}</button></div>
        </form>
      )}
      {resolved && <div className="callout ok">This conversation is resolved.</div>}

      <ConfirmDialog open={resolveOpen} onOpenChange={setResolveOpen} title="Resolve this conversation?" confirmLabel="Resolve"
        description="The customer can still write again; a new message reopens it with the bot." reason={{ optional: true, label: 'Resolution note (optional)', placeholder: 'e.g. Re-collection booked for tomorrow 7am' }}
        onConfirm={async (v) => { const d = await api.support.resolve(id, v.reason ?? ''); qc.setQueryData(['thread', id], d); refresh(); toast.success('Conversation resolved'); }} />
      {booking && <RefundDialog open={refundOpen} onOpenChange={setRefundOpen} booking={{ id: booking.id, code: booking.code, refundablePaise: booking.refundablePaise }} threadId={id} />}
    </section>
  );
}
