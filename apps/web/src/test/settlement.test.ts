import { describe, expect, it } from 'vitest';
import { partnerSplit } from '@uh/shared';
import { settlementTotals } from '@/lib/settlement';
import { mockDb } from '@/mock/server';

describe('settlement totals', () => {
  it('sums per-line partnerSplit (no re-derivation from a percentage)', () => {
    const lines = [
      { feePaise: 60000, commissionBps: 1000, taxable: false, refundPaise: 0 },
      { feePaise: 59900, commissionBps: 1000, taxable: false, refundPaise: 0 },
      { feePaise: 33333, commissionBps: 1200, taxable: true, refundPaise: 5000 },
    ];
    const t = settlementTotals(lines);
    const splits = lines.map((l) => partnerSplit(l.feePaise, { commissionBps: l.commissionBps, taxable: l.taxable }));
    expect(t.bookings).toBe(3);
    expect(t.grossPaise).toBe(153233);
    expect(t.commissionPaise).toBe(splits.reduce((a, s) => a + s.commission, 0));
    expect(t.gstPaise).toBe(splits.reduce((a, s) => a + s.gstOnCommission, 0));
    expect(t.tcsPaise).toBe(splits[2]!.tcs); // only the taxable line carries TCS
    expect(t.tdsPaise).toBe(splits.reduce((a, s) => a + s.tds, 0));
    expect(t.netPaise).toBe(splits.reduce((a, s) => a + s.partnerNet, 0) - 5000);
    // net + all deductions + refunds = gross
    expect(t.netPaise + t.commissionPaise + t.gstPaise + t.tcsPaise + t.tdsPaise + t.refundsPaise).toBe(t.grossPaise);
  });

  it('exempt healthcare lines carry zero TCS', () => {
    expect(settlementTotals([{ feePaise: 100000, commissionBps: 1000, taxable: false, refundPaise: 0 }]).tcsPaise).toBe(0);
  });

  it('every seeded hospital settlement matches its own lines', () => {
    const db = mockDb();
    expect(db.settlements.length).toBeGreaterThan(0);
    for (const s of db.settlements) {
      const t = settlementTotals(db.settlementLines[s.id]!);
      expect(s.netPaise).toBe(t.netPaise);
      expect(s.grossPaise).toBe(t.grossPaise);
    }
  });
});
