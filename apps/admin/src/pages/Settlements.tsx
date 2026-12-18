import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { rupees } from '@uh/shared';
import { api } from '@/api/endpoints';
import type { Settlement, SettlementStatus } from '@/api/types';
import { Card, Chip, Empty, ErrorState, PageHeader, Skeleton, Stat, TableSkeleton } from '@/ui/basics';
import { ConfirmDialog, Modal } from '@/ui/dialog';
import { useToast } from '@/ui/toast';
import { useAuth } from '@/auth/AuthContext';
import { addDaysYmd, fmtDate, fmtDateTime, istDate, mondayOf } from '@/lib/time';
import { downloadText, paiseToDecimal, toCsv } from '@/lib/csv';
import { lineBalances, sumTotals } from '@/lib/settlement';
import { MOCK, errorMessage } from '@/api/client';
import type { Tone } from '@/lib/booking';
import { gstr8Csv, gstr8Rows, invoiceFor, invoicesHtml, openPrintable, tdsCsv, tdsRows } from '@/lib/tax';

export const SSTATUS: Record<SettlementStatus, { label: string; tone: Tone }> = {
  draft: { label: 'Draft', tone: 'grey' }, approved: { label: 'Approved', tone: 'blue' }, paid: { label: 'Paid', tone: 'green' }, on_hold: { label: 'On hold', tone: 'orange' },
};

export function settlementCsv(items: Settlement[]) {
  return toCsv(
    ['partner', 'period_from', 'period_to', 'bookings', 'gross_inr', 'commission_inr', 'gst_on_commission_inr', 'tcs_inr', 'tds_inr', 'refunds_inr', 'net_payout_inr', 'status', 'utr', 'paid_at'],
    items.map((s) => [s.hospitalName, s.periodFrom, s.periodTo, s.bookings, paiseToDecimal(s.grossPaise), paiseToDecimal(s.commissionPaise), paiseToDecimal(s.gstPaise), paiseToDecimal(s.tcsPaise), paiseToDecimal(s.tdsPaise), paiseToDecimal(s.refundsPaise), paiseToDecimal(s.netPaise), s.status, s.utr ?? '', s.paidAt ?? '']),
  );
}

type Act = { kind: 'approve' | 'hold' | 'pay'; s: Settlement } | null;

export function Settlements() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [sp, setSp] = useSearchParams();
  const period = sp.get('period') ?? undefined;
  const q = useQuery({ queryKey: ['settlements', period ?? 'latest'], queryFn: () => api.settlements.list(period) });
  const [act, setAct] = useState<Act>(null);
  const [runOpen, setRunOpen] = useState(false);
  const refresh = () => void qc.invalidateQueries({ queryKey: ['settlements'] });
  const exportFile = async (name: string, get: () => string | Promise<string>, msg: string) => {
    try { downloadText(name, await get()); toast.success(msg); } catch (e) { toast.error(errorMessage(e)); }
  };
  // The API renders the official invoice; the mock (and the combined print-out) use src/lib/tax.ts.
  const openInvoice = async (s: Settlement) => {
    try { openPrintable(MOCK ? invoicesHtml([invoiceFor(s)]) : await api.settlements.invoiceHtml(s.id)); } catch (e) { toast.error(errorMessage(e)); }
  };

  const d = q.data;
  const totals = d ? sumTotals(d.items) : null;
  const consistent = d && totals ? d.items.every(lineBalances) && (Object.keys(totals) as (keyof typeof totals)[]).every((k) => totals[k] === d.totals[k]) : true;
  const tax = totals ? totals.gstPaise + totals.tcsPaise + totals.tdsPaise : 0;

  return (
    <>
      <PageHeader
        title="Settlements"
        sub={d ? <>Week of {fmtDate(d.periodFrom)} to {fmtDate(d.periodTo)} · payout on Tuesday {fmtDate(addDaysYmd(d.periodTo, 2))}</> : 'Weekly partner payouts'}
        actions={<>
          {d && (
            <div className="field" style={{ minWidth: 220 }}>
              <label htmlFor="period" className="sr-only">Period</label>
              <select id="period" className="select" value={d.periodFrom} onChange={(e) => setSp({ period: e.target.value }, { replace: true })}>
                {d.periods.map((p) => <option key={p.periodFrom} value={p.periodFrom}>{fmtDate(p.periodFrom)} – {fmtDate(p.periodTo)}</option>)}
              </select>
            </div>
          )}
          <button className="btn" disabled={!d?.items.length} onClick={() => { if (d) { downloadText(`settlement-${d.periodFrom}.csv`, settlementCsv(d.items)); toast.success('CSV downloaded'); } }}>Download CSV</button>
          {can('settlements.tax') && <>
            <button className="btn" disabled={!d?.items.length} onClick={() => d && void exportFile(`gstr8-tcs-${d.periodFrom}.csv`, () => (MOCK ? gstr8Csv(d.items) : api.settlements.gstr8Csv(d.periodFrom)), 'GSTR-8 TCS export downloaded')}>Export TCS (GSTR-8)</button>
            <button className="btn" disabled={!d?.items.length} onClick={() => d && void exportFile(`tds-194o-${d.periodFrom}.csv`, () => (MOCK ? tdsCsv(d.items) : api.settlements.tdsCsv(d.periodFrom)), 'TDS report downloaded')}>TDS report</button>
            <button className="btn" disabled={!d?.items.length} onClick={() => { if (d) openPrintable(invoicesHtml(d.items.map(invoiceFor).sort((a, b) => a.number.localeCompare(b.number)))); }}>Commission invoices</button>
          </>}
          {can('settlements.run') && <button className="btn dark" onClick={() => setRunOpen(true)}>Run settlement</button>}
        </>}
      />
      <div className="grid-4">
        {totals ? <>
          <Stat label="Fees through partners" value={rupees(totals.grossPaise)} foot={`${totals.bookings} completed bookings`} />
          <Stat label="Commission earned" value={rupees(totals.commissionPaise)} tone="#0F3FE0" />
          <Stat label="Tax to deposit" value={rupees(tax)} foot={`GST ${rupees(totals.gstPaise)} · TCS ${rupees(totals.tcsPaise)} · TDS ${rupees(totals.tdsPaise)}`} />
          <Stat label="Payable to partners" value={rupees(totals.netPaise)} tone="#0B7A3C" foot={totals.refundsPaise ? `after ${rupees(totals.refundsPaise)} refunds` : undefined} />
        </> : Array.from({ length: 4 }, (_, i) => <div key={i} className="stat"><Skeleton h={12} w="50%" /><div style={{ height: 10 }} /><Skeleton h={26} w="60%" /></div>)}
      </div>
      {q.isPending ? <TableSkeleton cols={11} rows={4} /> : q.isError ? <Card><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Card> : d!.items.length === 0 ? (
        <Card><Empty title="No settlement for this week yet" body="Run the settlement to build one line per partner from completed bookings." action={can('settlements.run') ? <button className="btn dark" onClick={() => setRunOpen(true)}>Run settlement</button> : undefined} /></Card>
      ) : (
        <>
          {!consistent && <div className="callout danger" role="alert">Totals do not add up. Do not approve; tell engineering.</div>}
          <div className="table-wrap auto">
            <table className="t compact">
              <caption className="sr-only">Settlement lines</caption>
              <thead><tr>
                <th scope="col">Partner</th><th scope="col" className="num hide-narrow">Bookings</th><th scope="col" className="num">Gross</th><th scope="col" className="num">Commission</th>
                <th scope="col" className="num">GST on it</th><th scope="col" className="num hide-narrow">TCS</th><th scope="col" className="num">TDS</th><th scope="col" className="num">Refunds</th>
                <th scope="col" className="num">Net payout</th><th scope="col">Status and actions</th>
              </tr></thead>
              <tbody>
                {d!.items.map((s) => (
                  <tr key={s.id}>
                    <th scope="row" style={{ whiteSpace: 'normal', minWidth: 150 }}>{s.hospitalName}{s.holdReason && <div className="small" style={{ color: '#8A3D05', fontWeight: 600, whiteSpace: 'normal' }}>{s.holdReason}</div>}{s.utr && <div className="small muted">UTR {s.utr}</div>}</th>
                    <td className="num hide-narrow">{s.bookings}</td><td className="num">{rupees(s.grossPaise)}</td><td className="num">{rupees(s.commissionPaise)}</td>
                    <td className="num">{rupees(s.gstPaise)}</td><td className="num hide-narrow">{s.tcsPaise ? rupees(s.tcsPaise) : <span className="muted">Exempt</span>}</td>
                    <td className="num">{rupees(s.tdsPaise)}</td><td className="num">{s.refundsPaise ? `− ${rupees(s.refundsPaise)}` : '₹0'}</td>
                    <td className="num" style={{ fontWeight: 800 }}>{rupees(s.netPaise)}{!!s.adjustmentsPaise && <div className="small muted" style={{ fontWeight: 600 }}>incl. adj. {s.adjustmentsPaise > 0 ? '+' : '−'} {rupees(Math.abs(s.adjustmentsPaise))}</div>}</td>
                    <td>
                      <div className="row wrap" style={{ gap: 6 }}>
                        <Chip tone={SSTATUS[s.status].tone}>{SSTATUS[s.status].label}</Chip>{s.paidAt && <span className="small muted nowrap">{fmtDateTime(s.paidAt)}</span>}
                        {can('settlements.approve') && (s.status === 'draft' || s.status === 'on_hold') && <button className="btn sm dark" onClick={() => setAct({ kind: 'approve', s })}>Approve</button>}
                        {can('settlements.approve') && (s.status === 'draft' || s.status === 'approved') && <button className="btn sm" onClick={() => setAct({ kind: 'hold', s })}>Hold</button>}
                        {can('settlements.pay') && s.status === 'approved' && <button className="btn sm primary" onClick={() => setAct({ kind: 'pay', s })}>Mark paid</button>}
                        {can('settlements.tax') && <button className="btn sm ghost" onClick={() => void openInvoice(s)} aria-label={`Commission invoice ${s.invoiceNo} for ${s.hospitalName}`}>Invoice</button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr>
                <th scope="row">Total</th><td className="num hide-narrow">{totals!.bookings}</td><td className="num">{rupees(totals!.grossPaise)}</td><td className="num">{rupees(totals!.commissionPaise)}</td>
                <td className="num">{rupees(totals!.gstPaise)}</td><td className="num hide-narrow">{rupees(totals!.tcsPaise)}</td><td className="num">{rupees(totals!.tdsPaise)}</td>
                <td className="num">{totals!.refundsPaise ? `− ${rupees(totals!.refundsPaise)}` : '₹0'}</td><td className="num">{rupees(totals!.netPaise)}</td><td />
              </tr></tfoot>
            </table>
          </div>
          {can('settlements.tax') && <TaxSummary items={d!.items} />}
          <div className="note">Net payout = gross − commission − GST on commission − TCS − TDS − refunds charged back ± adjustments. Doctor and diagnostic fees are exempt healthcare services, so TCS is ₹0. Built from each completed booking using the shared split rules.</div>
        </>
      )}

      <ConfirmDialog open={act?.kind === 'approve'} onOpenChange={(o) => !o && setAct(null)} title="Approve this payout?" confirmLabel="Approve" tone="dark"
        description={act ? <>{act.s.hospitalName} · <b>{rupees(act.s.netPaise)}</b> for {act.s.bookings} bookings. After approval it can be paid on Tuesday.</> : ''}
        onConfirm={async () => { if (!act) return; await api.settlements.approve(act.s.id); refresh(); toast.success(`${act.s.hospitalName} approved`); }} />
      <ConfirmDialog open={act?.kind === 'hold'} onOpenChange={(o) => !o && setAct(null)} title="Put payout on hold" confirmLabel="Hold payout" tone="danger"
        description={act ? `${act.s.hospitalName} will not be paid until someone approves it again.` : ''} reason={{ placeholder: 'e.g. Bank account re-verification pending' }}
        onConfirm={async (v) => { if (!act) return; await api.settlements.hold(act.s.id, v.reason); refresh(); toast.success('Payout on hold'); }} />
      <ConfirmDialog open={act?.kind === 'pay'} onOpenChange={(o) => !o && setAct(null)} title="Mark as paid" confirmLabel="Mark paid" tone="primary"
        description={act ? <>Record the bank transfer of <b>{rupees(act.s.netPaise)}</b> to {act.s.hospitalName}. This cannot be undone; the partner is told on WhatsApp and email.</> : ''}
        fields={[{ name: 'utr', label: 'Bank UTR', placeholder: 'e.g. HDFCN52026121812345', schema: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{12,22}$/, 'UTR is 12 to 22 letters and digits.') }]}
        onConfirm={async (v) => { if (!act) return; await api.settlements.pay(act.s.id, v.utr.trim().toUpperCase()); refresh(); toast.success(`${act.s.hospitalName} marked paid`); }} />
      <RunDialog open={runOpen} onOpenChange={setRunOpen} onDone={(from) => { setSp({ period: from }, { replace: true }); refresh(); }} />
    </>
  );
}

function RunDialog({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; onDone: (from: string) => void }) {
  const toast = useToast();
  const lastMon = addDaysYmd(mondayOf(istDate()), -7);
  const weeks = Array.from({ length: 6 }, (_, i) => addDaysYmd(lastMon, -7 * i));
  const [from, setFrom] = useState(lastMon);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <Modal open={open} onOpenChange={(o) => !busy && onOpenChange(o)} title="Run settlement"
      description="Builds one draft line per partner from bookings completed in the week. Lines already approved, held or paid are not changed.">
      <div className="field">
        <label htmlFor="run-week">Week (Monday to Sunday)</label>
        <select id="run-week" className="select" value={from} onChange={(e) => setFrom(e.target.value)}>
          {weeks.map((w) => <option key={w} value={w}>{fmtDate(w)} – {fmtDate(addDaysYmd(w, 6))}</option>)}
        </select>
      </div>
      {err && <div className="callout danger" role="alert">{err}</div>}
      <div className="actions">
        <button className="btn" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</button>
        <button className="btn dark" disabled={busy} onClick={async () => {
          setBusy(true); setErr(null);
          try { const r = await api.settlements.run(from, addDaysYmd(from, 6)); toast.success(`Settlement built · ${r.items.length} partners`); onDone(from); onOpenChange(false); } catch (e) { setErr(errorMessage(e)); } finally { setBusy(false); }
        }}>{busy ? 'Running…' : 'Run settlement'}</button>
      </div>
    </Modal>
  );
}

function TaxSummary({ items }: { items: Settlement[] }) {
  const g = gstr8Rows(items), t = tdsRows(items), inv = items.map(invoiceFor).sort((a, b) => a.number.localeCompare(b.number));
  const tcs = g.reduce((a, r) => a + r.tcsPaise, 0), tds = t.reduce((a, r) => a + r.tdsPaise, 0), gst = inv.reduce((a, i) => a + i.gstPaise, 0);
  const ties = tcs === items.reduce((a, s) => a + s.tcsPaise, 0) && tds === items.reduce((a, s) => a + s.tdsPaise, 0) && gst === items.reduce((a, s) => a + s.gstPaise, 0);
  const missing = items.filter((s) => !s.gstin || !s.pan).map((s) => s.hospitalName);
  return (
    <Card title="Tax for this period" aside={<Chip tone={ties ? 'green' : 'red'}>{ties ? 'Ties to settlement lines' : 'Does not tie'}</Chip>}>
      <div className="grid-3">
        <div className="callout"><b>GSTR-8 TCS (0.5%)</b><div className="small muted">{tcs ? rupees(tcs) : `₹0 · ${g.filter((r) => r.exempt).length} of ${g.length} partners exempt (healthcare)`}</div></div>
        <div className="callout"><b>TDS u/s 194-O (0.1%)</b><div className="small muted">{rupees(tds)} on {rupees(t.reduce((a, r) => a + r.grossPaise, 0))} gross</div></div>
        <div className="callout"><b>Commission invoices</b><div className="small muted">{inv.length} · {inv[0]?.number}{inv.length > 1 && ` to ${inv[inv.length - 1].number}`} · GST {rupees(gst)}</div></div>
      </div>
      {missing.length > 0 && <div className="callout warn">GSTIN or PAN missing for {missing.join(', ')}. Fix before filing.</div>}
    </Card>
  );
}
