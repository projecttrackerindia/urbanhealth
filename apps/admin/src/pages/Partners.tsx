import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Modal } from '@/ui/dialog';
import { errorMessage } from '@/api/client';
import { rupees } from '@uh/shared';
import { api } from '@/api/endpoints';
import type { DocKind, HospitalStatus, PartnerDetail as PD, PartnerDocument } from '@/api/types';
import { Card, CardSkeleton, Chip, Empty, ErrorState, KV, PageHeader, TableSkeleton } from '@/ui/basics';
import { ConfirmDialog } from '@/ui/dialog';
import { useToast } from '@/ui/toast';
import { useAuth } from '@/auth/AuthContext';
import type { Tone } from '@/lib/booking';
import { fmtDate, fmtDateTime } from '@/lib/time';

export const HSTATUS: Record<HospitalStatus, { label: string; tone: Tone }> = {
  draft: { label: 'Applied', tone: 'grey' }, in_review: { label: 'In review', tone: 'blue' }, live: { label: 'Live', tone: 'green' },
  paused: { label: 'Paused', tone: 'orange' }, rejected: { label: 'Rejected', tone: 'red' },
};
const HTYPE = { hospital: 'Hospital', clinic: 'Clinic', lab: 'Lab', diet_center: 'Diet centre' };
export const DOC_LABEL: Record<DocKind, string> = {
  clinical_establishment: 'Clinical establishment registration', lab_accreditation: 'Lab accreditation (NABL)', gst: 'GST registration',
  pan: 'PAN', cancelled_cheque: 'Cancelled cheque (payout account)', agreement: 'Partner agreement',
};
const TABS: { id: string; label: string }[] = [
  { id: '', label: 'All' }, { id: 'draft', label: 'Applied' }, { id: 'in_review', label: 'In review' }, { id: 'live', label: 'Live' },
  { id: 'paused', label: 'Paused' }, { id: 'review', label: 'Under review flag' },
];
const pct = (bps: number) => `${(bps / 100).toFixed(bps % 100 ? 1 : 0)}%`;

export function Partners() {
  const [sp, setSp] = useSearchParams();
  const status = sp.get('status') ?? '';
  const nav = useNavigate();
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [invite, setInvite] = useState(false);
  const q = useQuery({ queryKey: ['partners', 'list', status], queryFn: () => api.partners.list({ status: status as HospitalStatus | 'review' | '' }) });
  return (
    <>
      <PageHeader title="Partners" sub="Hospitals, clinics, labs and diet centres. Documents are checked here before a partner goes live."
        actions={can('partners.review') && <button className="btn primary" onClick={() => setInvite(true)}>+ Invite partner</button>} />
      <InvitePartnerDialog open={invite} onOpenChange={setInvite} onDone={(n) => { void qc.invalidateQueries({ queryKey: ['partners'] }); toast.success(`Invite sent to ${n}`); }} />
      <div className="tabs" role="tablist" aria-label="Partner status">
        {TABS.map((t) => (
          <button key={t.id} role="tab" className="tab" aria-selected={status === t.id} onClick={() => setSp(t.id ? { status: t.id } : {}, { replace: true })}>
            {t.label}{q.data && <span className="count">{q.data.counts[t.id || 'all'] ?? 0}</span>}
          </button>
        ))}
      </div>
      {q.isPending ? <TableSkeleton cols={8} rows={5} /> : q.isError ? <Card><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Card> : q.data.items.length === 0 ? <Card><Empty title="No partners here" /></Card> : (
        <div className="table-wrap auto">
          <table className="t">
            <caption className="sr-only">Partners</caption>
            <thead><tr><th scope="col">Partner</th><th scope="col">Type</th><th scope="col">Where</th><th scope="col">Status</th><th scope="col">Checks</th><th scope="col" className="num">Commission</th>{q.data.items.some((h) => h.bankLinked != null) && <th scope="col">Payout account</th>}<th scope="col" className="num">{q.data.items.some((h) => h.bookings30d != null) ? 'Bookings 30d' : 'Doctors'}</th><th scope="col"><span className="sr-only">Open</span></th></tr></thead>
            <tbody>
              {q.data.items.map((h) => (
                <tr key={h.id} onClick={() => nav(`/partners/${h.id}`)} style={{ cursor: 'pointer' }}>
                  <th scope="row">{h.name}{h.reviewFlag && <> <Chip tone="red">Review{h.clinicCancellations7d != null && ` · ${h.clinicCancellations7d} clinic cancels`}</Chip></>}</th>
                  <td>{HTYPE[h.type]}</td><td>{h.area && h.area !== h.city ? `${h.area}, ${h.city}` : h.city}</td>
                  <td><Chip tone={HSTATUS[h.status].tone}>{HSTATUS[h.status].label}</Chip></td>
                  <td className="num nowrap">{h.docsVerified != null ? `${h.docsVerified} of ${h.docsTotal}` : h.docsTotal != null ? `${h.docsTotal} uploaded` : '—'}</td>
                  <td className="num">{pct(h.commissionBps)}</td>{q.data.items.some((x) => x.bankLinked != null) && <td>{h.bankLinked ? <Chip tone="green">Linked{h.bankLast4 ? ` ••${h.bankLast4}` : ''}</Chip> : <Chip tone="orange">Not linked</Chip>}</td>}<td className="num">{h.bookings30d ?? h.providers}</td>
                  <td><Link to={`/partners/${h.id}`} onClick={(e) => e.stopPropagation()}>Open</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

type Act = { kind: 'verify' | 'reject'; doc: PartnerDocument } | { kind: 'live' | 'pause' | 'commission' | 'review' | 'reject_app' } | null;

export function PartnerDetail() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['partner', id], queryFn: () => api.partners.get(id) });
  const [act, setAct] = useState<Act>(null);
  const done = (d: PD, msg: string) => { qc.setQueryData(['partner', id], d); void qc.invalidateQueries({ queryKey: ['partners'] }); void qc.invalidateQueries({ queryKey: ['live'] }); toast.success(msg); };

  if (q.isPending) return <><PageHeader title="Partner" crumbs={<Link to="/partners">Partners</Link>} /><div className="grid-2"><CardSkeleton lines={7} /><CardSkeleton lines={5} /></div></>;
  if (q.isError) return <><PageHeader title="Partner" crumbs={<Link to="/partners">Partners</Link>} /><Card><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Card></>;
  const d = q.data, h = d.hospital;
  const verified = d.documents.filter((x) => x.status === 'verified').length;
  const canReview = can('partners.review');

  return (
    <>
      <PageHeader
        crumbs={<><Link to="/partners">Partners</Link> › {h.name}</>}
        title={<span className="row" style={{ gap: 12 }}>{h.name} <Chip tone={HSTATUS[h.status].tone}>{HSTATUS[h.status].label}</Chip>{d.reviewFlag && <Chip tone="red">Under review</Chip>}</span>}
        sub={<>{HTYPE[h.type]} · {h.area}, {h.city}{h.createdAt && ` · joined ${fmtDate(h.createdAt)}`} · {d.branches.length} {d.branches.length === 1 ? 'branch' : 'branches'}</>}
        actions={<>
          {canReview && h.status === 'live' && <button className="btn danger" onClick={() => setAct({ kind: 'pause' })}>Pause partner</button>}
          {canReview && (h.status === 'in_review' || h.status === 'draft') && <button className="btn danger" onClick={() => setAct({ kind: 'reject_app' })}>Reject application</button>}
          {canReview && h.status !== 'live' && h.status !== 'rejected' && (
            <button className="btn primary" disabled={d.goLiveBlockers.length > 0 && h.status !== 'paused'} onClick={() => setAct({ kind: 'live' })}>
              {h.status === 'paused' ? 'Resume (go live)' : d.goLiveBlockers.length ? `Make live · ${d.goLiveBlockers.length} ${d.goLiveBlockers.length === 1 ? 'step' : 'steps'} left` : 'Make live'}
            </button>
          )}
        </>}
      />
      {d.reviewFlag && (
        <div className="callout warn" role="status">
          <b>{d.clinicCancellations7d} clinic cancellations in the last 7 days.</b> Three in a week put a partner under review. Talk to the partner, then clear the flag or pause them.
          <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>{d.recentClinicCancellations.map((c) => <li key={c.bookingId}><Link to={`/bookings/${c.bookingId}`}>{c.code}</Link> · {fmtDateTime(c.at)} · {c.reason ?? 'no reason'}</li>)}</ul>
          {canReview && <div style={{ marginTop: 10 }}><button className="btn sm dark" onClick={() => setAct({ kind: 'review' })}>Clear review flag</button></div>}
        </div>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.4fr) minmax(0, 1fr)', gap: 14, alignItems: 'start' }}>
        <Card title="Documents" aside={<span className="small muted">{verified} of {d.documents.length} verified</span>}>
          {d.documents.length === 0 ? <Empty title="No documents uploaded yet" /> : (
            <ul className="col" style={{ listStyle: 'none', margin: 0, padding: 0, gap: 8 }}>
              {d.documents.map((doc, i) => (
                <li key={doc.id} className="row" style={{ padding: '10px 12px', borderRadius: 16, background: doc.status === 'verified' ? '#F2FBF6' : doc.status === 'rejected' ? '#FFF4F4' : 'var(--bg)', alignItems: 'flex-start' }}>
                  <div style={{ width: 28, height: 28, borderRadius: 14, flexShrink: 0, display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: 13, background: doc.status === 'verified' ? '#19B45F' : doc.status === 'rejected' ? '#C21F1F' : '#fff', color: doc.status === 'uploaded' ? 'var(--navy)' : '#fff' }} aria-hidden="true">
                    {doc.status === 'verified' ? '✓' : doc.status === 'rejected' ? '!' : i + 1}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 800 }}>{DOC_LABEL[doc.kind]}</div>
                    <div className="small muted">
                      {doc.status === 'verified' ? 'Verified' : doc.status === 'rejected' ? 'Rejected' : 'Uploaded, waiting for review'}{doc.uploadedAt && ` · ${fmtDate(doc.uploadedAt)}`}{doc.expiresAt && ` · expires ${fmtDate(doc.expiresAt)}`}
                    </div>
                    {doc.note && doc.status === 'rejected' && <div className="small" style={{ marginTop: 4, color: '#8A1414' }}>Note: {doc.note}</div>}
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    {doc.fileUrl ? <a className="btn sm" href={doc.fileUrl} target="_blank" rel="noreferrer">View file</a> : <span className="small muted" title={doc.fileKey}>File on S3</span>}
                    {canReview && doc.status !== 'verified' && <button className="btn sm dark" onClick={() => setAct({ kind: 'verify', doc })}>Verify</button>}
                    {canReview && doc.status !== 'rejected' && <button className="btn sm danger" onClick={() => setAct({ kind: 'reject', doc })}>Reject</button>}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {h.status !== 'live' && h.status !== 'rejected' && (
            <div className={`callout ${d.goLiveBlockers.length ? '' : 'ok'}`}>
              <b>Goes live when</b> the licence or accreditation is verified and the partner has accepted the agreement. Check the rest of the documents too.
              {d.goLiveBlockers.length > 0 && <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{d.goLiveBlockers.map((b) => <li key={b}>{b}</li>)}</ul>}
            </div>
          )}
        </Card>
        <div className="col" style={{ gap: 14 }}>
          <Card title="Commercial terms" aside={can('partners.commission') && <button className="btn sm" onClick={() => setAct({ kind: 'commission' })}>Edit commission</button>}>
            <KV k="Commission on fees" v={pct(h.commissionBps)} />
            <KV k="GST on commission" v="18%" />
            <KV k="Payout" v="Weekly, Tuesday, after completion" />
            <KV k="Payout account" v={h.bankAccountRef ? <Chip tone="green">Linked</Chip> : <Chip tone="orange">Not linked</Chip>} />
            <KV k="GSTIN" v={h.gstin || '—'} />
            <KV k="PAN" v={h.pan || '—'} />
          </Card>
          <Card title={d.stats ? 'Last 30 days' : 'Activity'}>
            {d.stats && <>
              <KV k="Bookings" v={d.stats.bookings30d} />
              <KV k="Completed" v={d.stats.completed30d} />
              <KV k="Fees earned (gross)" v={rupees(d.stats.gross30dPaise)} />
            </>}
            <KV k="Clinic cancellations (7 days)" v={d.clinicCancellations7d} />
            {d.rejectReason && <KV k="Rejected because" v={d.rejectReason} />}
          </Card>
          <Card title="Doctors and dietitians">
            {d.providers.length === 0 ? <Empty title="None added yet" /> : d.providers.map((p) => (
              <KV key={p.id} k={p.name} v={<Chip tone={p.status === 'active' ? 'green' : p.status === 'on_leave' ? 'orange' : 'grey'}>{p.kind === 'dietitian' ? 'Dietitian · ' : ''}{p.status.replace('_', ' ')}</Chip>} />
            ))}
          </Card>
          <Card title="Branches">
            {d.branches.length === 0 ? <Empty title="No branches yet" /> : d.branches.map((b) => <KV key={b.id} k={b.name} v={<span className="small">{b.area}, {b.city} · {b.phone}</span>} />)}
          </Card>
        </div>
      </div>

      <ConfirmDialog open={act?.kind === 'verify'} onOpenChange={(o) => !o && setAct(null)} title="Verify document?" confirmLabel="Mark verified" tone="dark"
        description={act?.kind === 'verify' ? `${DOC_LABEL[act.doc.kind]} for ${h.name}. Check the name, number and expiry match the application.` : ''}
        onConfirm={async () => { if (act?.kind !== 'verify') return; done(await api.partners.verifyDoc(id, act.doc.id), 'Document verified'); }} />
      <ConfirmDialog open={act?.kind === 'reject'} onOpenChange={(o) => !o && setAct(null)} title="Reject document" confirmLabel="Reject" tone="danger"
        description="The partner sees your note and is asked to upload it again." reason={{ label: 'Note for the partner (required)', placeholder: 'e.g. Account holder name does not match the GSTIN.' }}
        onConfirm={async (v) => { if (act?.kind !== 'reject') return; done(await api.partners.rejectDoc(id, act.doc.id, v.reason), 'Document rejected'); }} />
      <ConfirmDialog open={act?.kind === 'live'} onOpenChange={(o) => !o && setAct(null)} title={`Make ${h.name} live?`} confirmLabel="Make live"
        description="Their doctors and tests become bookable in the app right away, and the partner is told on WhatsApp and email." reason
        onConfirm={async (v) => done(await (h.status === 'paused' ? api.partners.resume(id, v.reason) : api.partners.goLive(id, v.reason)), `${h.name} is live`)} />
      <ConfirmDialog open={act?.kind === 'pause'} onOpenChange={(o) => !o && setAct(null)} title={`Pause ${h.name}?`} confirmLabel="Pause partner" tone="danger"
        description="New bookings stop at once. Existing bookings stay; cancel them one by one if needed." reason
        onConfirm={async (v) => done(await api.partners.pause(id, v.reason), `${h.name} paused`)} />
      <ConfirmDialog open={act?.kind === 'reject_app'} onOpenChange={(o) => !o && setAct(null)} title={`Reject ${h.name}?`} confirmLabel="Reject application" tone="danger"
        description="The partner is told on WhatsApp and email with your reason. They cannot go live unless they apply again." reason={{ label: 'Reason for the partner (required)', placeholder: 'e.g. Clinical establishment registration has expired.' }}
        onConfirm={async (v) => done(await api.partners.reject(id, v.reason), `${h.name} rejected`)} />
      <ConfirmDialog open={act?.kind === 'review'} onOpenChange={(o) => !o && setAct(null)} title="Clear review flag?" confirmLabel="Clear flag" tone="dark"
        description="Only cancellations after now count towards the next flag." reason={{ placeholder: 'e.g. Spoke to the medical director; doctor rota fixed from Monday.' }}
        onConfirm={async (v) => done(await api.partners.clearReview(id, v.reason), 'Review flag cleared')} />
      <ConfirmDialog open={act?.kind === 'commission'} onOpenChange={(o) => !o && setAct(null)} title="Edit commission" confirmLabel="Save commission"
        description="Applies to bookings made from now. Existing bookings keep the rate they were made at." reason
        fields={[{ name: 'pct', label: 'Commission (%)', type: 'number', defaultValue: String(h.commissionBps / 100), schema: z.coerce.number({ invalid_type_error: 'Enter a number.' }).min(0, 'Cannot be negative.').max(30, 'Maximum is 30%.').refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-9, 'Use at most 2 decimals.') as unknown as z.ZodTypeAny, hint: 'Default for new partners is set in Settings.' }]}
        onConfirm={async (v) => done(await api.partners.commission(id, Math.round(Number(v.pct) * 100), v.reason), 'Commission updated')} />
    </>
  );
}

const inviteSchema = z.object({
  name: z.string().trim().min(2, 'Enter the partner name.').max(120),
  email: z.string().trim().email('Enter a valid email.'),
  contactName: z.string().trim().max(100),
  phone: z.string().trim().regex(/^(\+?91)?[6-9]\d{9}$/, 'Enter a 10-digit Indian mobile number.'),
  city: z.string().trim().min(2, 'Enter the city.').max(60),
  type: z.enum(['hospital', 'clinic', 'lab', 'diet_center']),
});

function InvitePartnerDialog({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; onDone: (name: string) => void }) {
  const { register, handleSubmit, formState: { errors, isSubmitting }, reset } = useForm<z.infer<typeof inviteSchema>>({ resolver: zodResolver(inviteSchema), defaultValues: { name: '', contactName: '', email: '', phone: '', city: '', type: 'hospital' } });
  const [serverErr, setServerErr] = useState<string | null>(null);
  const submit = handleSubmit(async (v) => {
    setServerErr(null);
    try { await api.partners.invite({ name: v.name, contactName: v.contactName || undefined, email: v.email, phone: v.phone, city: v.city, type: v.type }); onDone(v.name); reset(); onOpenChange(false); } catch (e) { setServerErr(errorMessage(e)); }
  });
  const err = (k: keyof z.infer<typeof inviteSchema>) => errors[k] && <div className="err" role="alert">{errors[k]?.message}</div>;
  return (
    <Modal open={open} onOpenChange={(o) => { if (!isSubmitting) { onOpenChange(o); if (!o) { reset(); setServerErr(null); } } }} title="Invite a partner"
      description="They get an email with a sign-in link to start onboarding: documents, branches, doctors and the agreement.">
      <form className="col" onSubmit={submit} noValidate>
        <div className="field"><label htmlFor="ip-name">Hospital, clinic or lab name</label><input id="ip-name" className="input" aria-invalid={!!errors.name} {...register('name')} />{err('name')}</div>
        <div className="grid-2">
          <div className="field"><label htmlFor="ip-type">Type</label>
            <select id="ip-type" className="select" {...register('type')}>{Object.entries(HTYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          <div className="field"><label htmlFor="ip-city">City</label><input id="ip-city" className="input" placeholder="Kochi" aria-invalid={!!errors.city} {...register('city')} />{err('city')}</div>
        </div>
        <div className="field"><label htmlFor="ip-contact">Contact person (optional)</label><input id="ip-contact" className="input" {...register('contactName')} /></div>
        <div className="field"><label htmlFor="ip-email">Admin email</label><input id="ip-email" type="email" className="input" aria-invalid={!!errors.email} {...register('email')} />{err('email')}</div>
        <div className="field"><label htmlFor="ip-phone">Admin mobile</label><input id="ip-phone" className="input" inputMode="tel" aria-invalid={!!errors.phone} {...register('phone')} />{err('phone')}</div>
        {serverErr && <div className="callout danger" role="alert">{serverErr}</div>}
        <div className="actions"><button type="button" className="btn" onClick={() => onOpenChange(false)} disabled={isSubmitting}>Cancel</button><button type="submit" className="btn primary" disabled={isSubmitting}>{isSubmitting ? 'Inviting…' : 'Send invite'}</button></div>
      </form>
    </Modal>
  );
}
