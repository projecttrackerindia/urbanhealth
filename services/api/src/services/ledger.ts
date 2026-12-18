import { partnerSplit } from '@uh/shared';
import type { Booking, Hospital, LedgerKind, LedgerAccount } from '@prisma/client';
import type { Db, Tx } from '../db.js';
import { clock } from '../lib/clock.js';

/**
 * Double-entry style ledger (CONTRACT §6). TDS is not posted per booking: each settlement line withholds
 * exactly tds_bps of its gross (settlements.ts), as a partner→tax pair without a booking. Three books: partner (the hospital), platform (Urban Health)
 * and tax (GST / TCS / TDS payable). For every booking, the entries sum to what the gateway holds for it:
 * captured − refunded. Moves between books always net to zero.
 */
type Row = { account: LedgerAccount; kind: LedgerKind; amountPaise: number; memo?: string; method?: string };

/** TCS applies only to taxable supplies; doctor, diagnostic and dietitian fees are exempt healthcare. */
export const isTaxableSupply = (_b: Pick<Booking, 'type'>) => false;

async function write(tx: Tx, b: Pick<Booking, 'id' | 'hospitalId'>, rows: Row[]) {
  const data = rows.filter((r) => r.amountPaise !== 0).map((r) => ({ ...r, bookingId: b.id, hospitalId: b.hospitalId, at: clock.now() }));
  if (data.length) await tx.ledgerEntry.createMany({ data });
}

function splitRows(fee: number, s: ReturnType<typeof partnerSplit>, withTds = true): Row[] {
  return [
    { account: 'partner', kind: 'fee', amountPaise: fee },
    { account: 'partner', kind: 'commission', amountPaise: -s.commission },
    { account: 'platform', kind: 'commission', amountPaise: s.commission },
    { account: 'partner', kind: 'gst_on_commission', amountPaise: -s.gstOnCommission },
    { account: 'tax', kind: 'gst_on_commission', amountPaise: s.gstOnCommission },
    { account: 'partner', kind: 'tcs', amountPaise: -s.tcs },
    { account: 'tax', kind: 'tcs', amountPaise: s.tcs },
    ...(withTds
      ? ([
          { account: 'partner', kind: 'tds', amountPaise: -s.tds },
          { account: 'tax', kind: 'tds', amountPaise: s.tds },
        ] as Row[])
      : []),
  ];
}

/** Online payment captured: fee split to the partner, platform fee kept by Urban Health. */
export async function recordCapture(tx: Tx, b: Booking, h: Pick<Hospital, 'commissionBps'>) {
  const fee = b.feePaise - b.discountPaise;
  // TDS (s.194-O) is withheld once per settlement line on its gross, not per booking (see settlements.ts).
  const s = partnerSplit(fee, { commissionBps: h.commissionBps, taxable: isTaxableSupply(b), tdsBps: 0 });
  await write(tx, b, [...splitRows(fee, s, false), { account: 'platform', kind: 'fee', amountPaise: b.platformFeePaise, memo: 'platform fee (incl. GST)' }]);
}

/** Pay-at-clinic: the hospital holds the cash, so it owes commission + GST, recovered from the next payout. */
export async function recordPaidAtClinic(tx: Tx, b: Booking, h: Pick<Hospital, 'commissionBps'>, method: 'cash' | 'upi' | 'card' = 'cash') {
  const fee = b.feePaise - b.discountPaise;
  const s = partnerSplit(fee, { commissionBps: h.commissionBps, taxable: isTaxableSupply(b), tdsBps: 0 });
  await write(tx, b, [...splitRows(fee, s, false), { account: 'partner', kind: 'adjustment', amountPaise: -fee, memo: `collected at clinic (${method})`, method }]);
}

/** Refund: allocate to the fee first, then the platform fee; re-derive the split on what is left. */
export async function recordRefund(tx: Tx, b: Booking, h: Pick<Hospital, 'commissionBps'>, amount: number) {
  const tdsBps = 0;
  const prior = await tx.ledgerEntry.aggregate({ where: { bookingId: b.id, account: 'partner', kind: 'refund' }, _sum: { amountPaise: true } });
  const paidFee = b.feePaise - b.discountPaise;
  const feeLeft0 = paidFee + (prior._sum.amountPaise ?? 0);
  const feePart = Math.min(amount, feeLeft0);
  const platformPart = amount - feePart;
  const taxable = isTaxableSupply(b);
  const s0 = partnerSplit(feeLeft0, { commissionBps: h.commissionBps, taxable, tdsBps });
  const s1 = partnerSplit(feeLeft0 - feePart, { commissionBps: h.commissionBps, taxable, tdsBps });
  const d = (k: 'commission' | 'gstOnCommission' | 'tcs' | 'tds') => s0[k] - s1[k];
  await write(tx, b, [
    { account: 'partner', kind: 'refund', amountPaise: -feePart },
    { account: 'partner', kind: 'commission', amountPaise: d('commission') },
    { account: 'platform', kind: 'commission', amountPaise: -d('commission') },
    { account: 'partner', kind: 'gst_on_commission', amountPaise: d('gstOnCommission') },
    { account: 'tax', kind: 'gst_on_commission', amountPaise: -d('gstOnCommission') },
    { account: 'partner', kind: 'tcs', amountPaise: d('tcs') },
    { account: 'tax', kind: 'tcs', amountPaise: -d('tcs') },
    { account: 'partner', kind: 'tds', amountPaise: d('tds') },
    { account: 'tax', kind: 'tds', amountPaise: -d('tds') },
    { account: 'platform', kind: 'refund', amountPaise: -platformPart, memo: 'platform fee refunded' },
  ]);
}

export async function bookingLedgerSum(db: Db, bookingId: string) {
  const r = await db.ledgerEntry.aggregate({ where: { bookingId }, _sum: { amountPaise: true } });
  return r._sum.amountPaise ?? 0;
}

export async function partnerShare(db: Db, bookingId: string) {
  const r = await db.ledgerEntry.aggregate({ where: { bookingId, account: 'partner' }, _sum: { amountPaise: true } });
  return r._sum.amountPaise ?? 0;
}
