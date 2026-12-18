import type { LedgerEntry, Settlement } from '@prisma/client';
import { prisma } from '../db.js';
import { deps } from '../deps.js';
import { AppError, notFound, unprocessable } from '../lib/errors.js';
import { clock } from '../lib/clock.js';
import { istDate, istWeekStart } from '../lib/time.js';
import type { Actor } from '../lib/auth.js';
import { notifyHospitalRoles } from '../notify/index.js';
import { toCsv } from '../lib/http.js';
import { isTaxableSupply } from './ledger.js';
import { DEFAULTS, bps } from '@uh/shared';
import { getSetting } from './settings.js';
import { config } from '../config.js';

/** The previous Mon–Sun week in IST, relative to `now`. */
export function previousWeek(now = clock.now()) {
  const thisWeek = istWeekStart(now);
  return { from: new Date(thisWeek.getTime() - 7 * 86_400_000), to: thisWeek };
}

export function totals(entries: Pick<LedgerEntry, 'kind' | 'amountPaise' | 'bookingId'>[]) {
  const sum = (k: string) => entries.filter((e) => e.kind === k).reduce((s, e) => s + e.amountPaise, 0);
  const t = {
    grossPaise: sum('fee'),
    commissionPaise: -sum('commission'),
    gstPaise: -sum('gst_on_commission'),
    tcsPaise: -sum('tcs'),
    tdsPaise: -sum('tds'),
    refundsPaise: -sum('refund'),
    adjustmentsPaise: sum('adjustment'),
    netPaise: entries.filter((e) => e.kind !== 'payout').reduce((s, e) => s + e.amountPaise, 0),
    bookingCount: new Set(entries.map((e) => e.bookingId).filter(Boolean)).size,
  };
  return t;
}

/**
 * Build draft settlements from the ledger: every unsettled partner entry whose booking was released
 * (completed / report ready / cancelled / no-show) before the period end. Late refunds roll into the next week.
 */
export async function runSettlements(period = previousWeek(), only?: { hospitalId?: string }) {
  const hospitals = await prisma.hospital.findMany({ where: { id: only?.hospitalId, status: { in: ['live', 'paused'] } }, select: { id: true } });
  const created: Settlement[] = [];
  for (const h of hospitals) {
    const s = await prisma.$transaction(async (tx) => {
      const existing = await tx.settlement.findUnique({ where: { hospitalId_periodFrom_periodTo: { hospitalId: h.id, periodFrom: period.from, periodTo: period.to } } });
      if (existing) return null;
      const entries = await tx.ledgerEntry.findMany({
        where: {
          hospitalId: h.id,
          account: 'partner',
          settlementId: null,
          OR: [{ booking: { releasedAt: { lt: period.to } } }, { bookingId: null, at: { lt: period.to } }],
        },
      });
      if (!entries.length) return null;
      // TDS u/s 194-O: exactly tds_bps of the line's gross, withheld once per line.
      const tdsBps = await getSetting('tds_bps', tx);
      const tds = bps(entries.filter((e) => e.kind === 'fee').reduce((a, e) => a + e.amountPaise, 0), tdsBps);
      const t = { ...totals(entries), tdsPaise: tds };
      const clinicCollections: Record<string, number> = { cash: 0, upi: 0, card: 0 };
      for (const e of entries) if (e.kind === 'adjustment' && e.method) clinicCollections[e.method] = (clinicCollections[e.method] ?? 0) - e.amountPaise;
      t.netPaise -= tds;
      const hosp = await tx.hospital.findUniqueOrThrow({ where: { id: h.id }, select: { gstin: true, pan: true } });
      const bookings = await tx.booking.findMany({ where: { id: { in: entries.map((e) => e.bookingId).filter(Boolean) as string[] } }, select: { id: true, type: true } });
      const taxableIds = new Set(bookings.filter((b) => isTaxableSupply(b)).map((b) => b.id));
      const taxable = entries.filter((e) => e.bookingId && taxableIds.has(e.bookingId));
      const fy = financialYear(period.from);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'invoice:' + fy}, 0))`;
      const last = await tx.settlement.aggregate({ where: { invoiceFy: fy }, _max: { invoiceSeq: true } });
      const seq = (last._max.invoiceSeq ?? 0) + 1;
      const st = await tx.settlement.create({ data: {
        hospitalId: h.id, periodFrom: period.from, periodTo: period.to, ...t, status: 'draft', clinicCollections,
        gstin: hosp.gstin, pan: hosp.pan,
        taxablePaise: taxable.filter((e) => e.kind === 'fee').reduce((s2, e) => s2 + e.amountPaise, 0),
        taxableRefundsPaise: -taxable.filter((e) => e.kind === 'refund').reduce((s2, e) => s2 + e.amountPaise, 0),
        invoiceFy: fy, invoiceSeq: seq, invoiceNo: `UH/CI/${fy}/${String(seq).padStart(4, '0')}`,
      } });
      await tx.ledgerEntry.updateMany({ where: { id: { in: entries.map((e) => e.id) } }, data: { settlementId: st.id } });
      if (tds) {
        await tx.ledgerEntry.createMany({ data: [
          { hospitalId: h.id, account: 'partner', kind: 'tds', amountPaise: -tds, settlementId: st.id, memo: `TDS 194-O @ ${tdsBps} bps` },
          { hospitalId: h.id, account: 'tax', kind: 'tds', amountPaise: tds, memo: `TDS 194-O @ ${tdsBps} bps, settlement ${st.id}` },
        ] });
      }
      return st;
    });
    if (s) created.push(s);
  }
  return created;
}

async function get(id: string) {
  const s = await prisma.settlement.findUnique({ where: { id } });
  if (!s) throw notFound('Settlement');
  return s;
}

export async function approveSettlement(id: string, a: Actor) {
  const s = await get(id);
  if (s.status !== 'draft' && s.status !== 'on_hold') throw new AppError(409, 'invalid_settlement_state', `Settlement is ${s.status}`);
  return prisma.settlement.update({ where: { id }, data: { status: 'approved', approvedBy: a.userId, holdReason: null } });
}

export async function holdSettlement(id: string, reason: string) {
  const s = await get(id);
  if (s.status === 'paid') throw new AppError(409, 'invalid_settlement_state', 'Settlement is already paid');
  return prisma.settlement.update({ where: { id }, data: { status: 'on_hold', holdReason: reason } });
}

/**
 * Pay an approved settlement, then write a payout ledger entry that zeroes the partner balance.
 * With `utr`, finance records a transfer it made outside the gateway (bank NEFT/RTGS) instead.
 */
export async function paySettlement(id: string, manualUtr?: string) {
  const s = await get(id);
  if (s.status !== 'approved') throw new AppError(409, 'invalid_settlement_state', 'Only approved settlements can be paid');
  const h = await prisma.hospital.findUniqueOrThrow({ where: { id: s.hospitalId } });
  if (s.netPaise <= 0) throw unprocessable('nothing_to_pay', 'Net amount is not positive; it carries to the next week');
  if (!manualUtr && !h.bankAccountRef) throw unprocessable('no_bank_account', 'Hospital has no linked payout account');
  // Claim first so a double click cannot pay twice.
  const claimed = await prisma.settlement.updateMany({ where: { id, status: 'approved', transferId: null }, data: { transferId: 'pending' } });
  if (!claimed.count) throw new AppError(409, 'invalid_settlement_state', 'Settlement is already being paid');
  try {
    const p = manualUtr ? { transferId: `manual:${manualUtr}`, utr: manualUtr } : await deps().gateway.payout({ account: h.bankAccountRef!, amountPaise: s.netPaise, reference: s.id });
    return await prisma.$transaction(async (tx) => {
      await tx.ledgerEntry.create({ data: { hospitalId: s.hospitalId, account: 'partner', kind: 'payout', amountPaise: -s.netPaise, settlementId: s.id, memo: `payout ${p.utr}` } });
      const paid = await tx.settlement.update({ where: { id }, data: { status: 'paid', transferId: p.transferId, utr: p.utr, paidAt: clock.now() } });
      await notifyHospitalRoles(tx, s.hospitalId, ['hospital_admin'], 'payout_sent', { amountPaise: s.netPaise, period: `${istDate(s.periodFrom)} to ${istDate(new Date(s.periodTo.getTime() - 1))}`, utr: p.utr, settlementId: s.id });
      return paid;
    });
  } catch (e) {
    await prisma.settlement.update({ where: { id }, data: { transferId: null } });
    throw e instanceof AppError ? e : new AppError(502, 'payout_failed', 'The payout could not be sent');
  }
}

export async function statementCsv(id: string) {
  const s = await get(id);
  const entries = await prisma.ledgerEntry.findMany({ where: { settlementId: id, account: 'partner' }, include: { booking: { select: { code: true, type: true, mode: true, startsAt: true, status: true } } }, orderBy: { at: 'asc' } });
  const by = new Map<string, typeof entries>();
  for (const e of entries) {
    if (e.kind === 'payout') continue;
    const k = e.bookingId ?? `adj:${e.id}`;
    by.set(k, [...(by.get(k) ?? []), e]);
  }
  const rows: unknown[][] = [];
  for (const [, es] of by) {
    const b = es[0]!.booking;
    const t = totals(es);
    rows.push([b?.code ?? (es[0]!.kind === 'tds' ? 'TDS_194O' : 'ADJUSTMENT'), b ? istDate(b.startsAt) : istDate(es[0]!.at), b?.type ?? '', b?.mode ?? '', b?.status ?? es[0]!.memo ?? '',
      t.grossPaise / 100, t.commissionPaise / 100, t.gstPaise / 100, t.tcsPaise / 100, t.tdsPaise / 100, t.refundsPaise / 100, t.adjustmentsPaise / 100, t.netPaise / 100,
      es.find((e) => e.method)?.method ?? '']);
  }
  rows.push(['TOTAL', '', '', '', s.status, s.grossPaise / 100, s.commissionPaise / 100, s.gstPaise / 100, s.tcsPaise / 100, s.tdsPaise / 100, s.refundsPaise / 100, s.adjustmentsPaise / 100, s.netPaise / 100, '']);
  return toCsv(['booking', 'date', 'type', 'mode', 'status', 'fee_inr', 'commission_inr', 'gst_on_commission_inr', 'tcs_inr', 'tds_inr', 'refunds_inr', 'adjustments_inr', 'net_inr', 'collected_at_clinic_by'], rows);
}

/** Indian financial year (April–March) of an instant, in IST: "2026-27". */
export function financialYear(d: Date) {
  const ist = new Date(d.getTime() + 330 * 60_000);
  const y = ist.getUTCFullYear();
  const start = ist.getUTCMonth() >= 3 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

const r2 = (p: number) => (p / 100).toFixed(2);

async function periodLines(periodFrom: Date) {
  return prisma.settlement.findMany({ where: { periodFrom }, include: { hospital: { select: { name: true, gstin: true, pan: true } } }, orderBy: { hospital: { name: 'asc' } } });
}

/** GSTR-8 (TCS under s.52), one line per partner GSTIN. Exempt healthcare supplies carry TCS 0 and are labelled. */
export async function gstr8Csv(periodFrom: Date) {
  const lines = await periodLines(periodFrom);
  const byGstin = new Map<string, { name: string; gstin: string; gross: number; returns: number; taxable: number; taxableReturns: number; tcs: number }>();
  for (const s of lines) {
    const gstin = s.gstin ?? s.hospital.gstin ?? 'MISSING';
    const g = byGstin.get(gstin) ?? { name: s.hospital.name, gstin, gross: 0, returns: 0, taxable: 0, taxableReturns: 0, tcs: 0 };
    g.gross += s.grossPaise; g.returns += s.refundsPaise; g.taxable += s.taxablePaise; g.taxableReturns += s.taxableRefundsPaise; g.tcs += s.tcsPaise;
    byGstin.set(gstin, g);
  }
  const all = [...byGstin.values()];
  const rows = all.map((g) => [g.name, g.gstin, r2(g.gross), r2(g.returns), r2(g.gross - g.returns), r2(g.taxable - g.taxableReturns), r2(g.tcs), g.taxable ? 'taxable' : 'exempt healthcare (TCS 0)']);
  const sum = (k: 'gross' | 'returns' | 'taxable' | 'taxableReturns' | 'tcs') => all.reduce((a2, g) => a2 + g[k], 0);
  rows.push(['TOTAL', '', r2(sum('gross')), r2(sum('returns')), r2(sum('gross') - sum('returns')), r2(sum('taxable') - sum('taxableReturns')), r2(sum('tcs')), '']);
  return toCsv(['partner', 'gstin', 'gross_supplies_inr', 'returns_inr', 'net_supplies_inr', 'net_taxable_inr', `tcs_inr_at_${DEFAULTS.tcsBps / 100}pct`, 'note'], rows);
}

/** TDS under s.194-O: each line is exactly tds_bps of its gross. */
export async function tdsCsv(periodFrom: Date) {
  const lines = await periodLines(periodFrom);
  const tdsBps = await getSetting('tds_bps');
  const rows = lines.map((s) => [s.hospital.name, s.pan ?? s.hospital.pan ?? 'MISSING', r2(s.grossPaise), `${(tdsBps / 100).toFixed(2)}%`, r2(s.tdsPaise)]);
  const g = lines.reduce((a2, s) => a2 + s.grossPaise, 0);
  const t = lines.reduce((a2, s) => a2 + s.tdsPaise, 0);
  rows.push(['TOTAL', '', r2(g), '', r2(t)]);
  return toCsv(['partner', 'pan', 'gross_inr', 'rate', 'tds_inr'], rows);
}

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Printable commission tax invoice (A4). CGST+SGST within the same state, IGST otherwise. */
export async function invoiceHtml(id: string) {
  const s = await prisma.settlement.findUnique({ where: { id }, include: { hospital: true } });
  if (!s) throw notFound('Settlement');
  const supplierGstin = config.UH_GSTIN ?? '';
  const partnerGstin = s.gstin ?? s.hospital.gstin ?? '';
  const intra = !!supplierGstin && supplierGstin.slice(0, 2) === partnerGstin.slice(0, 2);
  const gst = s.gstPaise;
  const half = Math.floor(gst / 2);
  const taxRows = intra
    ? `<tr><td>CGST 9%</td><td class="r">${r2(half)}</td></tr><tr><td>SGST 9%</td><td class="r">${r2(gst - half)}</td></tr>`
    : `<tr><td>IGST 18%</td><td class="r">${r2(gst)}</td></tr>`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(s.invoiceNo)}</title>
<style>@page{size:A4;margin:16mm}body{font:13px/1.5 system-ui,sans-serif;color:#0A1638}h1{font-size:20px;margin:0 0 4px}table{width:100%;border-collapse:collapse;margin-top:12px}td,th{border-bottom:1px solid #ddd;padding:6px;text-align:left}.r{text-align:right}.grid{display:flex;justify-content:space-between;gap:24px}</style></head>
<body><h1>Tax invoice</h1><div>Invoice no. <b>${esc(s.invoiceNo)}</b> · Date ${esc(s.createdAt.toISOString().slice(0, 10))}</div>
<div class="grid"><div><h3>Supplier</h3>${esc(config.UH_LEGAL_NAME)}<br>${esc(config.UH_ADDRESS ?? '')}<br>GSTIN ${esc(supplierGstin || 'not set')}</div>
<div><h3>Recipient</h3>${esc(s.hospital.name)}<br>${esc(s.hospital.area)}, ${esc(s.hospital.city)}<br>GSTIN ${esc(partnerGstin || 'MISSING')}</div></div>
<table><tr><th>Description</th><th class="r">Amount (INR)</th></tr>
<tr><td>Platform commission, SAC ${esc(config.UH_SAC)}, period ${esc(istDate(s.periodFrom))} to ${esc(istDate(new Date(s.periodTo.getTime() - 1)))}</td><td class="r">${r2(s.commissionPaise)}</td></tr>
${taxRows}<tr><th>Total</th><th class="r">${r2(s.commissionPaise + gst)}</th></tr></table>
<p>Commission and GST are deducted from the weekly settlement. This is a computer-generated invoice.</p></body></html>`;
}
