import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { partnerSplit, rupees, TERMINAL } from '@uh/shared';
import { api } from '@/api/endpoints';
import { ApiError } from '@/api/client';
import { Card, CardSkeleton, Chip, Empty, ErrorState, KV, PageHeader, StatusChip } from '@/ui/basics';
import { ForceTransitionDialog, RefundDialog } from '@/ui/actions';
import { MODE_LABEL, TYPE_LABEL, forceTargets, statusLabel } from '@/lib/booking';
import { fmtDate, fmtDateTime, fmtTime } from '@/lib/time';
import { useAuth } from '@/auth/AuthContext';
import { paymentText } from './Bookings';
import { isUhRole, ROLE_LABEL } from '@/lib/perm';

const CH: Record<string, string> = { whatsapp: 'WhatsApp', email: 'Email', push: 'Push', inapp: 'In-app' };
const ROLE_TEXT: Record<string, string> = { customer: 'Customer', front_desk: 'Front desk', hospital_admin: 'Hospital admin', doctor: 'Doctor', dietitian: 'Dietitian', lab_staff: 'Lab staff', collector: 'Collector', system: 'Automatic' };

export function BookingDetail() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const [force, setForce] = useState(false);
  const [refund, setRefund] = useState(false);
  const q = useQuery({ queryKey: ['booking', id], queryFn: () => api.bookings.get(id) });

  if (q.isPending) return <><PageHeader title="Booking" crumbs={<Link to="/bookings">Bookings</Link>} /><div className="grid-2"><CardSkeleton lines={8} /><CardSkeleton lines={8} /></div></>;
  if (q.isError) return <><PageHeader title="Booking" crumbs={<Link to="/bookings">Bookings</Link>} /><Card><ErrorState error={q.error} title={q.error instanceof ApiError && q.error.status === 404 ? 'Booking not found' : undefined} onRetry={() => void q.refetch()} /></Card></>;

  const d = q.data;
  const b = d.booking;
  const split = partnerSplit(b.feePaise - b.discountPaise, { commissionBps: b.commissionBps });
  const canForce = can('bookings.force') && forceTargets(b.type, b.mode, b.status).length > 0;
  const canRefund = can('refunds.create') && d.refundablePaise > 0;

  return (
    <>
      <PageHeader
        crumbs={<><Link to="/bookings">Bookings</Link> › {b.code}</>}
        title={<span className="row" style={{ gap: 12 }}>{b.code} <StatusChip status={b.status} /></span>}
        sub={<>{TYPE_LABEL[b.type]} · {MODE_LABEL[b.mode]} · {fmtDate(b.startsAt)} at {fmtTime(b.startsAt)} · {b.hospitalName}</>}
        actions={<>
          {can('bookings.force') && <button className="btn" onClick={() => setForce(true)} disabled={!canForce} title={TERMINAL.includes(b.status) ? 'Closed bookings cannot change status' : undefined}>Force status</button>}
          {can('refunds.create') && <button className="btn primary" onClick={() => setRefund(true)} disabled={!canRefund} title={d.refundablePaise <= 0 ? 'Nothing left to refund' : undefined}>Issue refund</button>}
        </>}
      />
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.25fr) minmax(0, 1fr)', gap: 14, alignItems: 'start' }}>
        <div className="col" style={{ gap: 14 }}>
          <Card title="Timeline" aside={<span className="small muted">India time</span>}>
            <ol className="timeline" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {d.events.map((e, i) => {
                const admin = isUhRole(e.actorRole);
                return (
                  <li key={e.id} className="tl-item">
                    <div className="tl-time">{fmtDateTime(e.at)}</div>
                    <div className="tl-rail"><div className={`tl-dot ${admin ? 'admin' : ''}`} />{i < d.events.length - 1 && <div className="tl-line" />}</div>
                    <div className="tl-body">
                      <div className="tl-title">{e.from ? statusLabel(e.to) : `Booked · ${statusLabel(e.to)}`}</div>
                      <div className="tl-meta">{e.actorRole === 'system' ? 'Automatic' : <>{e.actorName && `${e.actorName} · `}{admin ? `${ROLE_LABEL[e.actorRole as keyof typeof ROLE_LABEL]} (override)` : ROLE_TEXT[e.actorRole] ?? e.actorRole}</>}{e.from && <> · from {statusLabel(e.from)}</>}</div>
                      {e.reason && <div className="tl-reason">Reason: {e.reason}</div>}
                    </div>
                  </li>
                );
              })}
            </ol>
            <div className="note">Every change is logged with who made it and when. Admin overrides also need a reason.</div>
          </Card>
          <Card title="Payments">
            {d.payments.length === 0 ? <Empty title={b.payMode === 'at_clinic' ? 'Pays at the clinic' : 'No payment yet'} body={b.payMode === 'at_clinic' ? 'Front desk marks it paid at check-in.' : undefined} /> : (
              <div className="table-wrap auto" style={{ boxShadow: 'none' }}>
                <table className="t compact">
                  <thead><tr><th>Order</th><th>Method</th><th>Status</th><th className="num">Amount</th><th>When</th></tr></thead>
                  <tbody>{d.payments.map((p) => (
                    <tr key={p.id}><th scope="row" className="small">{p.orderId}<div className="muted">{p.paymentId ?? '—'}</div></th><td>{p.method ?? '—'}</td>
                      <td><Chip tone={p.status === 'captured' ? 'green' : p.status === 'failed' ? 'red' : p.status === 'created' ? 'purple' : 'orange'}>{p.status.replace('_', ' ')}</Chip></td>
                      <td className="num">{rupees(p.amountPaise)}</td><td className="nowrap">{fmtDateTime(p.capturedAt ?? p.createdAt)}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </Card>
          <Card title="Refunds" aside={<span className="small muted">Left to refund {rupees(d.refundablePaise)}</span>}>
            {d.refunds.length === 0 ? <Empty title="No refunds" /> : (
              <div className="table-wrap auto" style={{ boxShadow: 'none' }}>
                <table className="t">
                  <thead><tr><th>When</th><th>Reason</th><th>By</th><th>Status</th><th className="num">Amount</th></tr></thead>
                  <tbody>{d.refunds.map((r) => (
                    <tr key={r.id}><td className="nowrap">{fmtDateTime(r.createdAt)}</td><td>{r.reason}</td><td>{r.initiatedBy.name}</td>
                      <td><Chip tone={r.status === 'processed' ? 'green' : r.status === 'failed' ? 'red' : 'orange'}>{r.status}</Chip>{r.utr && <div className="small muted">UTR {r.utr}</div>}</td>
                      <td className="num">{rupees(r.amountPaise)}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </Card>
          <Card title="Messages sent">
            {d.notifications.length === 0 ? <Empty title="No messages sent yet" /> : (
              <ul className="col" style={{ listStyle: 'none', margin: 0, padding: 0, gap: 8 }}>
                {d.notifications.map((n) => (
                  <li key={n.id} className="callout" style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                    <div className="col" style={{ gap: 4 }}>
                      {(n.deliveries ?? [{ channel: n.channel, status: 'sent', sentAt: n.sentAt }]).map((x, i) => (
                        <Chip key={i} tone={x.status === 'failed' ? 'red' : x.status === 'sent' || x.status === 'delivered' ? (x.channel === 'whatsapp' ? 'green' : 'blue') : 'orange'} title={x.lastError ?? undefined}>
                          {CH[x.channel] ?? x.channel}{x.status !== 'sent' ? ` · ${x.status}` : ''}
                        </Chip>
                      ))}
                    </div>
                    <div style={{ flex: 1 }}><div style={{ fontWeight: 800 }}>{n.title}</div><div className="small muted">{n.body}</div></div>
                    <div className="small muted nowrap">{n.sentAt ? fmtDateTime(n.sentAt) : 'queued'}{n.readAt && ' · read'}</div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        <div className="col" style={{ gap: 14 }}>
          <Card title="Where the money goes">
            <KV k="Customer paid" v={b.payMode === 'at_clinic' ? 'At clinic' : rupees(b.totalPaise)} />
            <KV k="Consultation or test fee" v={rupees(b.feePaise)} />
            {b.discountPaise > 0 && <KV k="Discount" v={`− ${rupees(b.discountPaise)}`} />}
            <KV k="Platform fee (Urban Health, incl. GST)" v={rupees(b.platformFeePaise)} />
            <div className="divider" />
            <KV k={<b style={{ color: 'var(--navy)' }}>Hospital, after deductions</b>} v={<span style={{ color: 'var(--green)' }}>{rupees(split.partnerNet)}</span>} />
            <KV k={`Commission ${(b.commissionBps / 100).toFixed(b.commissionBps % 100 ? 1 : 0)}%`} v={rupees(split.commission)} />
            <KV k="GST on commission 18%" v={rupees(split.gstOnCommission)} />
            <KV k="TCS (GST s.52)" v={split.tcs ? rupees(split.tcs) : 'Exempt (healthcare)'} />
            <KV k="TDS (s.194-O)" v={rupees(split.tds)} />
            <div className="note">The hospital’s share is held until the booking is completed, then paid in the weekly settlement.</div>
          </Card>
          <Card title="People on this booking">
            <KV k="Patient" v={<>{d.patient.name}<div className="small muted">{d.patient.relation}{d.patient.gender && ` · ${d.patient.gender}`}{d.patient.dob && ` · born ${d.patient.dob.slice(0, 4)}`}</div></>} />
            <KV k="Booked by" v={<>{d.customer.name || '—'}<div className="small muted">{d.customer.phone}{d.customer.email && ` · ${d.customer.email}`}</div></>} />
            <KV k="Hospital" v={<>{b.hospitalName}{b.branchName && <div className="small muted">{b.branchName}</div>}</>} />
            <KV k={b.type === 'lab' ? 'Tests' : b.type === 'diet' ? 'Dietitian' : 'Doctor'} v={b.providerName ?? b.labTestNames.join(', ')} />
            <KV k="Payment" v={paymentText(b)} />
            {b.tokenNo != null && <KV k="Token" v={`#${b.tokenNo}`} />}
            {b.cancelReason && <KV k="Cancel reason" v={b.cancelReason} />}
            {b.notes && <KV k="Notes" v={b.notes} />}
          </Card>
        </div>
      </div>
      <ForceTransitionDialog open={force} onOpenChange={setForce} booking={b} />
      <RefundDialog open={refund} onOpenChange={setRefund} booking={{ id: b.id, code: b.code, refundablePaise: d.refundablePaise }} />
    </>
  );
}
