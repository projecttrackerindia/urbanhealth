// Settlement maths. Totals are always the sum of per-booking shared partnerSplit() results (§6),
// never a percentage of the gross, so rounding matches the ledger line by line.
import { partnerSplit } from '@uh/shared';
import type { SettlementLine } from '@/api/types';

export type SettlementTotals = { bookings: number; grossPaise: number; commissionPaise: number; gstPaise: number; tcsPaise: number; tdsPaise: number; refundsPaise: number; netPaise: number };

export function settlementTotals(lines: Pick<SettlementLine, 'feePaise' | 'commissionBps' | 'taxable' | 'refundPaise'>[], tdsBps?: number): SettlementTotals {
  const t: SettlementTotals = { bookings: 0, grossPaise: 0, commissionPaise: 0, gstPaise: 0, tcsPaise: 0, tdsPaise: 0, refundsPaise: 0, netPaise: 0 };
  for (const l of lines) {
    const s = partnerSplit(l.feePaise, { commissionBps: l.commissionBps, taxable: l.taxable, tdsBps });
    t.bookings += 1;
    t.grossPaise += s.gross; t.commissionPaise += s.commission; t.gstPaise += s.gstOnCommission;
    t.tcsPaise += s.tcs; t.tdsPaise += s.tds; t.refundsPaise += l.refundPaise;
    t.netPaise += s.partnerNet - l.refundPaise;
  }
  return t;
}
