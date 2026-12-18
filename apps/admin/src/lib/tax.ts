// Tax exports for a settlement period: GSTR-8 (TCS, GST s.52), TDS (s.194-O) and commission tax invoices.
// Amounts come from settlement lines, which are sums of the shared partnerSplit (contract §6); rates come from DEFAULTS.
import { DEFAULTS, bps, rupees } from '@uh/shared';
import type { Settlement } from '@/api/types';
import { toCsv, paiseToDecimal } from './csv';
import { fmtDate } from './time';

/** Indian financial year (April–March) of a yyyy-MM-dd date, e.g. 2026-12-13 → "2026-27". */
export function financialYear(ymd: string): string {
  const [y, m] = ymd.split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}
export const invoiceNumber = (fy: string, n: number) => `UH/CI/${fy}/${String(n).padStart(4, '0')}`;

/** Urban Health's own details on invoices. Set VITE_UH_* in env; placeholders until the CA confirms them. */
export const SUPPLIER = {
  name: (import.meta.env.VITE_UH_LEGAL_NAME as string | undefined) || 'Urban Health (legal name not set)',
  gstin: (import.meta.env.VITE_UH_GSTIN as string | undefined) || '',
  address: (import.meta.env.VITE_UH_ADDRESS as string | undefined) || 'Registered address not set',
  sac: (import.meta.env.VITE_UH_SAC as string | undefined) || '996211',
};

// ---------- GSTR-8 (TCS by e-commerce operator)
export type Gstr8Row = {
  hospitalName: string; gstin: string; grossPaise: number; returnsPaise: number; netTaxablePaise: number; tcsPaise: number; exempt: boolean;
};
export function gstr8Rows(lines: Settlement[]): Gstr8Row[] {
  return lines.map((s) => ({
    hospitalName: s.hospitalName, gstin: s.gstin, grossPaise: s.grossPaise, returnsPaise: s.refundsPaise,
    netTaxablePaise: Math.max(0, s.taxablePaise - s.taxableRefundsPaise),
    tcsPaise: s.tcsPaise, // per-booking partnerSplit TCS (0 unless the supply is taxable)
    exempt: s.taxablePaise === 0,
  }));
}
export function gstr8Csv(lines: Settlement[]) {
  const rows = gstr8Rows(lines);
  const t = rows.reduce((a, r) => ({ g: a.g + r.grossPaise, r: a.r + r.returnsPaise, n: a.n + r.netTaxablePaise, c: a.c + r.tcsPaise }), { g: 0, r: 0, n: 0, c: 0 });
  const p = lines[0];
  return toCsv(
    ['period_from', 'period_to', 'partner', 'partner_gstin', 'gross_supplies_inr', 'returns_inr', 'net_taxable_inr', 'tcs_rate_pct', 'tcs_inr', 'note'],
    [
      ...rows.map((r) => [p?.periodFrom, p?.periodTo, r.hospitalName, r.gstin || 'NOT ON FILE', paiseToDecimal(r.grossPaise), paiseToDecimal(r.returnsPaise), paiseToDecimal(r.netTaxablePaise), (DEFAULTS.tcsBps / 100).toFixed(2), paiseToDecimal(r.tcsPaise), r.exempt ? 'Exempt healthcare services: no TCS' : '']),
      [p?.periodFrom, p?.periodTo, 'TOTAL', '', paiseToDecimal(t.g), paiseToDecimal(t.r), paiseToDecimal(t.n), '', paiseToDecimal(t.c), ''],
    ],
  );
}

// ---------- TDS u/s 194-O
export type TdsRow = { hospitalName: string; pan: string; grossPaise: number; rateBps: number; tdsPaise: number };
export function tdsRows(lines: Settlement[]): TdsRow[] {
  return lines.map((s) => ({ hospitalName: s.hospitalName, pan: s.pan, grossPaise: s.grossPaise, rateBps: DEFAULTS.tdsBps, tdsPaise: s.tdsPaise }));
}
export function tdsCsv(lines: Settlement[]) {
  const rows = tdsRows(lines);
  const p = lines[0];
  return toCsv(
    ['period_from', 'period_to', 'partner', 'partner_pan', 'gross_amount_inr', 'tds_rate_pct', 'tds_inr'],
    [
      ...rows.map((r) => [p?.periodFrom, p?.periodTo, r.hospitalName, r.pan || 'NOT ON FILE', paiseToDecimal(r.grossPaise), (r.rateBps / 100).toFixed(2), paiseToDecimal(r.tdsPaise)]),
      [p?.periodFrom, p?.periodTo, 'TOTAL', '', paiseToDecimal(rows.reduce((a, r) => a + r.grossPaise, 0)), '', paiseToDecimal(rows.reduce((a, r) => a + r.tdsPaise, 0))],
    ],
  );
}

// ---------- Commission tax invoices
export type Invoice = {
  number: string; date: string; hospitalName: string; gstin: string; pan: string; periodFrom: string; periodTo: string; bookings: number;
  taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; gstPaise: number; totalPaise: number; intraState: boolean;
};
export function invoiceFor(s: Settlement): Invoice {
  const intraState = !!SUPPLIER.gstin && !!s.gstin && SUPPLIER.gstin.slice(0, 2) === s.gstin.slice(0, 2);
  const gst = s.gstPaise; // = Σ partnerSplit.gstOnCommission (18%)
  const cgst = intraState ? Math.floor(gst / 2) : 0;
  return {
    number: s.invoiceNo, date: s.periodTo, hospitalName: s.hospitalName, gstin: s.gstin, pan: s.pan, periodFrom: s.periodFrom, periodTo: s.periodTo, bookings: s.bookings,
    taxablePaise: s.commissionPaise, cgstPaise: cgst, sgstPaise: intraState ? gst - cgst : 0, igstPaise: intraState ? 0 : gst, gstPaise: gst, totalPaise: s.commissionPaise + gst, intraState,
  };
}
/** Expected GST on a commission at the contract rate; used to check invoices. */
export const expectedGst = (commissionPaise: number) => bps(commissionPaise, DEFAULTS.gstOnCommissionBps);

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

function invoiceBlock(i: Invoice) {
  const row = (k: string, v: string, b = false) => `<tr${b ? ' class="b"' : ''}><td>${esc(k)}</td><td class="r">${esc(v)}</td></tr>`;
  return `<section class="inv">
  <header><div><div class="brand">${esc(SUPPLIER.name)}</div><div class="m">${esc(SUPPLIER.address)}</div><div class="m">GSTIN ${esc(SUPPLIER.gstin || 'not set')}</div></div>
  <div class="r"><h1>Tax invoice</h1><div class="m">No. <b>${esc(i.number)}</b></div><div class="m">Date ${esc(fmtDate(i.date))}</div></div></header>
  <div class="grid"><div><div class="k">Billed to</div><b>${esc(i.hospitalName)}</b><div class="m">GSTIN ${esc(i.gstin || 'not on file')} · PAN ${esc(i.pan || 'not on file')}</div></div>
  <div><div class="k">Period</div>${esc(fmtDate(i.periodFrom))} to ${esc(fmtDate(i.periodTo))}<div class="m">${i.bookings} completed bookings</div></div></div>
  <table><thead><tr><th>Description</th><th class="r">Amount</th></tr></thead><tbody>
  ${row(`Platform commission on booking fees (SAC ${SUPPLIER.sac})`, rupees(i.taxablePaise))}
  ${i.intraState ? row('CGST 9%', rupees(i.cgstPaise)) + row('SGST 9%', rupees(i.sgstPaise)) : row('IGST 18%', rupees(i.igstPaise))}
  ${row('Total', rupees(i.totalPaise), true)}
  </tbody></table>
  <p class="m">Commission and GST are deducted from the partner's weekly settlement; no separate payment is due. Computer-generated invoice.</p>
</section>`;
}

/** A printable HTML document (one invoice per page). The browser's print dialog saves it as PDF. */
export function invoicesHtml(invoices: Invoice[]): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Commission invoices ${esc(invoices[0]?.periodFrom ?? '')}</title>
<style>
body{font-family:'Plus Jakarta Sans',system-ui,sans-serif;color:#0A1638;margin:0;background:#EEF2FB}
.inv{background:#fff;max-width:760px;margin:24px auto;padding:40px;border-radius:16px;page-break-after:always;break-after:page}
.inv:last-child{page-break-after:auto;break-after:auto}
header{display:flex;justify-content:space-between;gap:24px;border-bottom:2px solid #0A1638;padding-bottom:16px}
h1{margin:0;font-size:22px}.brand{font-size:20px;font-weight:800}.m{font-size:12px;color:#4B587C;margin-top:4px}.k{font-size:11px;font-weight:800;letter-spacing:1px;color:#4B587C;text-transform:uppercase}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin:20px 0}.r{text-align:right}
table{width:100%;border-collapse:collapse;font-size:14px}th{text-align:left;font-size:11px;letter-spacing:1px;color:#4B587C;border-bottom:1px solid #E3E8F4;padding:8px 0}
td{padding:10px 0;border-bottom:1px solid #EEF1F7}tr.b td{font-weight:800;border-top:2px solid #0A1638;border-bottom:0}
.bar{position:sticky;top:0;background:#0A1638;color:#fff;padding:10px 16px;display:flex;justify-content:space-between;align-items:center}
.bar button{font:inherit;font-weight:800;padding:8px 14px;border-radius:10px;border:0;cursor:pointer}
@media print{body{background:#fff}.bar{display:none}.inv{margin:0;border-radius:0;max-width:none;padding:24px}@page{size:A4;margin:14mm}}
</style></head><body>
<div class="bar"><span>${invoices.length} commission invoice${invoices.length === 1 ? '' : 's'}</span><button onclick="window.print()">Print or save as PDF</button></div>
${invoices.map(invoiceBlock).join('\n')}
</body></html>`;
}

export function openPrintable(html: string) {
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  const w = window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return w;
}
