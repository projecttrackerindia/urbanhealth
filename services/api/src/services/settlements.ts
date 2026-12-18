import type { LedgerEntry, Settlement } from '@prisma/client';
import { prisma } from '../db.js';
import { deps } from '../deps.js';
import { AppError, notFound, unprocessable } from '../lib/errors.js';
import { clock } from '../lib/clock.js';
import { istDate, istWeekStart } from '../lib/time.js';
import type { Actor } from '../lib/auth.js';
import { notifyHospitalRoles } from '../notify/index.js';
import { toCsv } from '../lib/http.js';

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
      const t = totals(entries);
      const st = await tx.settlement.create({ data: { hospitalId: h.id, periodFrom: period.from, periodTo: period.to, ...t, status: 'draft' } });
      await tx.ledgerEntry.updateMany({ where: { id: { in: entries.map((e) => e.id) } }, data: { settlementId: st.id } });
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

/** Pay an approved settlement: payout via the gateway, then a payout ledger entry that zeroes the partner balance. */
export async function paySettlement(id: string) {
  const s = await get(id);
  if (s.status !== 'approved') throw new AppError(409, 'invalid_settlement_state', 'Only approved settlements can be paid');
  const h = await prisma.hospital.findUniqueOrThrow({ where: { id: s.hospitalId } });
  if (s.netPaise <= 0) throw unprocessable('nothing_to_pay', 'Net amount is not positive; it carries to the next week');
  if (!h.bankAccountRef) throw unprocessable('no_bank_account', 'Hospital has no linked payout account');
  // Claim first so a double click cannot pay twice.
  const claimed = await prisma.settlement.updateMany({ where: { id, status: 'approved', transferId: null }, data: { transferId: 'pending' } });
  if (!claimed.count) throw new AppError(409, 'invalid_settlement_state', 'Settlement is already being paid');
  try {
    const p = await deps().gateway.payout({ account: h.bankAccountRef, amountPaise: s.netPaise, reference: s.id });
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
    rows.push([b?.code ?? 'ADJUSTMENT', b ? istDate(b.startsAt) : istDate(es[0]!.at), b?.type ?? '', b?.mode ?? '', b?.status ?? es[0]!.memo ?? '',
      t.grossPaise / 100, t.commissionPaise / 100, t.gstPaise / 100, t.tcsPaise / 100, t.tdsPaise / 100, t.refundsPaise / 100, t.adjustmentsPaise / 100, t.netPaise / 100]);
  }
  rows.push(['TOTAL', '', '', '', s.status, s.grossPaise / 100, s.commissionPaise / 100, s.gstPaise / 100, s.tcsPaise / 100, s.tdsPaise / 100, s.refundsPaise / 100, s.adjustmentsPaise / 100, s.netPaise / 100]);
  return toCsv(['booking', 'date', 'type', 'mode', 'status', 'fee_inr', 'commission_inr', 'gst_on_commission_inr', 'tcs_inr', 'tds_inr', 'refunds_inr', 'adjustments_inr', 'net_inr'], rows);
}
