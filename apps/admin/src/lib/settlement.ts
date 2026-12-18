// Settlement maths. Built only from the shared partnerSplit (contract §6): never re-implemented.
import { partnerSplit } from '@uh/shared';
import type { SettlementTotals } from '@/api/types';

export type SettleItem = { feePaise: number; taxable?: boolean };

export type SettlementLineCalc = SettlementTotals;

/**
 * One hospital's line for a period: sum of partnerSplit over each settled booking,
 * minus refunds charged back to the partner in the period.
 */
export function settlementLine(items: SettleItem[], commissionBps: number, tdsBps: number, refundsPaise: number): SettlementLineCalc {
  const acc = { bookings: 0, grossPaise: 0, commissionPaise: 0, gstPaise: 0, tcsPaise: 0, tdsPaise: 0, refundsPaise, netPaise: 0 };
  for (const it of items) {
    const s = partnerSplit(it.feePaise, { commissionBps, taxable: !!it.taxable, tdsBps });
    acc.bookings += 1;
    acc.grossPaise += s.gross;
    acc.commissionPaise += s.commission;
    acc.gstPaise += s.gstOnCommission;
    acc.tcsPaise += s.tcs;
    acc.tdsPaise += s.tds;
    acc.netPaise += s.partnerNet;
  }
  acc.netPaise -= refundsPaise;
  return acc;
}

export function sumTotals(lines: SettlementTotals[]): SettlementTotals {
  const t: SettlementTotals = { bookings: 0, grossPaise: 0, commissionPaise: 0, gstPaise: 0, tcsPaise: 0, tdsPaise: 0, refundsPaise: 0, netPaise: 0 };
  for (const l of lines) for (const k of Object.keys(t) as (keyof SettlementTotals)[]) t[k] += l[k];
  return t;
}

/** A line is internally consistent when net = gross − deductions − refunds. */
export const lineBalances = (l: SettlementTotals & { adjustmentsPaise?: number }) =>
  l.netPaise === l.grossPaise - l.commissionPaise - l.gstPaise - l.tcsPaise - l.tdsPaise - l.refundsPaise + (l.adjustmentsPaise ?? 0);
