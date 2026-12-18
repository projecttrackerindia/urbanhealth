import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { rupees } from '@uh/shared';
import { api } from '@/api/endpoints';
import type { LiveAlert } from '@/api/types';
import { Card, CardSkeleton, Empty, ErrorState, PageHeader, Skeleton, Stat } from '@/ui/basics';
import { fmtDay, fmtTime, istDate } from '@/lib/time';
import { useAuth } from '@/auth/AuthContext';

const BAR = ['#C5D6FF', '#8FB0FF', '#5B8CFF', '#2460FF', '#0F3FE0', '#19B45F'];
const KIND: Record<LiveAlert['kind'], { big: (a: LiveAlert) => string; lbl: string }> = {
  doctor_late: { big: (a) => (a.minutes != null ? `+${a.minutes}` : '!'), lbl: 'doctor late' },
  payment_failed: { big: () => '₹', lbl: 'pay failed' },
  clinic_cancellation: { big: () => '✕', lbl: 'clinic cancel' },
  review_flag: { big: () => '!', lbl: 'review' },
  support_sla: { big: (a) => (a.minutes != null ? `+${a.minutes}` : '!'), lbl: 'support' },
  refund_failed: { big: () => '₹', lbl: 'refund failed' },
  messages_failed: { big: () => '!', lbl: 'messages' },
};

export function Live() {
  const { can } = useAuth();
  const q = useQuery({ queryKey: ['live'], queryFn: api.live, refetchInterval: 15_000 });
  const d = q.data;
  const healthy = d && d.alerts.filter((a) => a.severity === 'high').length === 0;

  return (
    <>
      <PageHeader
        title="Live operations"
        sub={<>{fmtDay(new Date())} · updates every 15 seconds{d && <> · last at {fmtTime(d.at)}</>}</>}
        actions={d && (
          <div className="row" style={{ padding: '8px 14px', borderRadius: 14, background: healthy ? '#E2F8EC' : '#FFF1E2', color: healthy ? '#075C2C' : '#7A3A0A', fontSize: 13, fontWeight: 800 }} role="status">
            <span style={{ width: 8, height: 8, borderRadius: 4, background: healthy ? '#0B7A3C' : '#B84406', boxShadow: `0 0 0 4px ${healthy ? 'rgba(11,122,60,.2)' : 'rgba(184,68,6,.2)'}` }} />
            {healthy ? 'All systems normal' : `${d.alerts.filter((a) => a.severity === 'high').length} urgent alerts`}
          </div>
        )}
      />
      {q.isError && !d ? <Card><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Card> : (
        <>
          <div className="grid-4">
            {d ? (
              <>
                <Stat label="Bookings today" value={d.counts.today} foot={`${d.counts.completedToday} done${d.counts.grossTodayPaise != null ? ` · ${rupees(d.counts.grossTodayPaise)} paid` : ''}`} />
                <Stat label="In progress now" value={d.counts.inProgress} tone="#0F3FE0" foot="checked in, in call or lab in progress" />
                <Stat label="Need attention" value={d.counts.needAttention} warn={d.counts.needAttention > 0} foot={d.counts.needAttention ? 'see the list below' : 'nothing waiting'} />
                <Stat label="Cancelled or missed" value={d.counts.cancelledToday + d.counts.noShowToday} foot={`${d.counts.cancelledToday} cancelled · ${d.counts.noShowToday} no-show`} />
              </>
            ) : Array.from({ length: 4 }, (_, i) => <div key={i} className="stat"><Skeleton h={12} w="50%" /><div style={{ height: 10 }} /><Skeleton h={28} w="40%" /></div>)}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: 10 }}>
            {(d?.byStage ?? Array.from({ length: 6 }, (_, i) => ({ stage: `s${i}`, count: -1 }))).map((s, i) => (
              <div key={s.stage} className="stage">
                {s.count < 0 ? <><Skeleton h={10} /><Skeleton h={22} w="30%" /></> : <>
                  <div className="k" title={s.stage}>{s.stage}</div>
                  <div className="v">{s.count}</div>
                  <div className="bar" style={{ background: BAR[i] }} />
                </>}
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start' }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              {!d ? <CardSkeleton lines={6} /> : (
                <Card title="Needs attention" aside={<span className="small muted">Most urgent first</span>}>
                  {d.alerts.length === 0 ? <Empty title="Nothing needs attention" body="Late doctors, failed payments, clinic cancellations and review flags show up here." /> : (
                    <ul className="col" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                      {d.alerts.map((a) => (
                        <li key={a.id} className={`alert-row ${a.severity}`}>
                          <div className="when"><div className="big">{KIND[a.kind].big(a)}</div><div className="lbl">{KIND[a.kind].lbl}</div></div>
                          <div className="what"><div className="t">{a.title}</div>{(a.detail || a.at) && <div className="d">{[a.detail, a.at && fmtTime(a.at)].filter(Boolean).join(' · ')}</div>}</div>
                          {a.bookingId && <Link className="btn sm" to={`/bookings/${a.bookingId}`}>Open booking</Link>}
                          {a.kind === 'review_flag' && a.hospitalId && can('partners.view') && <Link className="btn sm dark" to={`/partners/${a.hospitalId}`}>Review partner</Link>}
                          {a.threadId && can('support.view') && <Link className="btn sm dark" to={`/support?thread=${a.threadId}`}>Open chat</Link>}
                          {!a.threadId && a.kind === 'support_sla' && can('support.view') && <Link className="btn sm dark" to="/support">Open inbox</Link>}
                          {a.kind === 'refund_failed' && <Link className="btn sm" to="/refunds?status=failed">Open refunds</Link>}
                          {a.kind === 'payment_failed' && !a.bookingId && <Link className="btn sm" to={`/bookings?status=payment_failed&date=${istDate()}`}>Open bookings</Link>}
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              )}
            </div>
            <div className="col" style={{ width: 300, flexShrink: 0, gap: 14 }}>
              <section className="card dark">
                <h2 style={{ fontSize: 16 }}>Partners and payments</h2>
                {d ? <>
                  {d.partners.live != null && <div className="kv" style={{ color: '#fff' }}><span style={{ color: '#C9D6F7' }}>Live hospitals</span><span>{d.partners.live}</span></div>}
                  <div className="kv"><span style={{ color: '#C9D6F7' }}>Waiting for review</span><span>{d.partners.inReview}</span></div>
                  {d.partners.providersOnShift != null && <div className="kv"><span style={{ color: '#C9D6F7' }}>Doctors and dietitians active</span><span>{d.partners.providersOnShift}</span></div>}
                  {d.counts.pendingPaymentAll != null && <div className="kv"><span style={{ color: '#C9D6F7' }}>Waiting for payment (all days)</span><span>{d.counts.pendingPaymentAll}</span></div>}
                  {d.counts.paymentFailures24h != null && <div className="kv"><span style={{ color: '#C9D6F7' }}>Payment failures (24 h)</span><span style={{ color: d.counts.paymentFailures24h ? '#FFB45C' : '#6FE3A5' }}>{d.counts.paymentFailures24h}</span></div>}
                  {d.counts.clinicCancellations24h != null && <div className="kv"><span style={{ color: '#C9D6F7' }}>Clinic cancellations (24 h)</span><span style={{ color: d.counts.clinicCancellations24h ? '#FFB45C' : '#6FE3A5' }}>{d.counts.clinicCancellations24h}</span></div>}
                  {d.counts.lateDoctors != null && <div className="kv"><span style={{ color: '#C9D6F7' }}>Doctors late now</span><span style={{ color: d.counts.lateDoctors ? '#FFB45C' : '#6FE3A5' }}>{d.counts.lateDoctors}</span></div>}
                  <div className="kv"><span style={{ color: '#C9D6F7' }}>Under review (3 clinic cancels)</span><span style={{ color: d.partners.reviewFlags ? '#FFB45C' : '#6FE3A5' }}>{d.partners.reviewFlags || 'None'}</span></div>
                </> : <Skeleton h={80} />}
              </section>
              <Card title={<h2 style={{ fontSize: 16 }}>Claude support agent</h2>}>
                {d ? <div className="note" style={{ fontSize: 13 }}>{d.support.botResolvedToday != null && <>Handled {d.support.botResolvedToday} chats today on its own. </>}{d.support.handedOffToday != null && <>{d.support.handedOffToday} handed to a person. </>}<b>{d.support.waitingHuman} waiting for a person</b>{d.support.withHuman != null && <>, {d.support.withHuman} with an agent</>}.</div> : <Skeleton h={40} />}
                {can('support.view') && <Link className="btn primary" to="/support">Open support inbox</Link>}
              </Card>
            </div>
          </div>
        </>
      )}
    </>
  );
}
