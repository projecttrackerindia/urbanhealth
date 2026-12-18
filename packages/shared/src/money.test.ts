import { describe, expect, it } from 'vitest';
import { DEFAULTS, bps, quote, partnerSplit, refundFor, rupees } from './money';

const H = 3_600_000;
const start = new Date('2026-12-20T05:00:00Z');
const q = { feePaise: 50000, platformFeePaise: 1900, discountPaise: 0 };

describe('money', () => {
  it('bps rounds half up', () => {
    expect(bps(10000, 1000)).toBe(1000);
    expect(bps(5, 1000)).toBe(1); // 0.5 -> 1
    expect(bps(4, 1000)).toBe(0);
  });

  it('quote: online adds the platform fee, at_clinic does not', () => {
    expect(quote(50000, { payMode: 'online' })).toEqual({ feePaise: 50000, platformFeePaise: 1900, discountPaise: 0, totalPaise: 51900, freeFollowUp: false });
    expect(quote(50000, { payMode: 'at_clinic' })).toEqual({ feePaise: 50000, platformFeePaise: 0, discountPaise: 0, totalPaise: 50000, freeFollowUp: false });
    expect(quote(50000, { payMode: 'online', platformFeePaise: 2500 }).totalPaise).toBe(52500);
  });

  it('quote: free follow-up is fully free, discounts are capped at the fee', () => {
    expect(quote(50000, { payMode: 'online', freeFollowUp: true })).toEqual({ feePaise: 0, platformFeePaise: 0, discountPaise: 0, totalPaise: 0, freeFollowUp: true });
    expect(quote(500, { payMode: 'online', discountPaise: 900 }).discountPaise).toBe(500);
  });

  it('partnerSplit: 10% commission, 18% GST on it, 0.1% TDS, no TCS for exempt healthcare', () => {
    const s = partnerSplit(50000);
    expect(s).toEqual({ gross: 50000, commission: 5000, gstOnCommission: 900, tcs: 0, tds: 50, partnerNet: 44050 });
    expect(s.commission + s.gstOnCommission + s.tcs + s.tds + s.partnerNet).toBe(s.gross);
  });

  it('partnerSplit: TCS 0.5% only for taxable supplies; custom rates', () => {
    expect(partnerSplit(100000, { taxable: true }).tcs).toBe(500);
    expect(partnerSplit(100000, { commissionBps: 1200, tdsBps: 0 })).toMatchObject({ commission: 12000, gstOnCommission: 2160, tds: 0, partnerNet: 85840 });
  });

  it('refunds by the patient: ≥4h full fee, 1–4h half, <1h nothing; platform fee kept', () => {
    expect(refundFor(q, start, new Date(start.getTime() - 4 * H), 'patient')).toEqual({ refundPaise: 50000, percent: 100, includesPlatformFee: false, rule: 'patient_4h_plus' });
    expect(refundFor(q, start, new Date(start.getTime() - 4 * H + 1), 'patient').percent).toBe(50);
    expect(refundFor(q, start, new Date(start.getTime() - 1 * H), 'patient')).toEqual({ refundPaise: 25000, percent: 50, includesPlatformFee: false, rule: 'patient_1_to_4h' });
    expect(refundFor(q, start, new Date(start.getTime() - 1 * H + 1), 'patient')).toEqual({ refundPaise: 0, percent: 0, includesPlatformFee: false, rule: 'patient_under_1h' });
    expect(refundFor(q, start, new Date(start.getTime() + H), 'patient').refundPaise).toBe(0);
  });

  it('refunds by the clinic or Urban Health are 100% including the platform fee', () => {
    for (const by of ['clinic', 'urban_health'] as const) {
      expect(refundFor(q, start, new Date(start.getTime() + H), by)).toEqual({ refundPaise: 51900, percent: 100, includesPlatformFee: true, rule: 'clinic_cancel_full' });
    }
  });

  it('refunds are on the fee actually paid (after discount); half rounds', () => {
    expect(refundFor({ feePaise: 50001, platformFeePaise: 1900, discountPaise: 0 }, start, new Date(start.getTime() - 2 * H), 'patient').refundPaise).toBe(25001);
    expect(refundFor({ feePaise: 50000, platformFeePaise: 1900, discountPaise: 10000 }, start, new Date(start.getTime() - 5 * H), 'patient').refundPaise).toBe(40000);
  });

  it('refund windows can be overridden (admin settings); omitted fields fall back to defaults', () => {
    const now = new Date(start.getTime() - 10 * H);
    expect(refundFor(q, start, now, 'patient').percent).toBe(100);
    expect(refundFor(q, start, now, 'patient', { fullRefundHours: 24 }).percent).toBe(50);
    expect(refundFor(q, start, now, 'patient', { fullRefundHours: 24, halfRefundHours: 12 }).percent).toBe(0);
    expect(refundFor(q, start, new Date(start.getTime() - 2 * H), 'patient', { halfRefundHours: 3 }).percent).toBe(0);
    expect(refundFor(q, start, now, 'clinic', { fullRefundHours: 999 }).percent).toBe(100);
  });

  it('defaults match the contract', () => {
    expect(DEFAULTS).toMatchObject({ platformFeePaise: 1900, commissionBps: 1000, gstOnCommissionBps: 1800, tcsBps: 50, tdsBps: 10, supportBotRefundCapPaise: 50000, supportAgentRefundCapPaise: 200000, freeFollowUpDays: 7 });
  });

  it('rupees formats Indian style', () => {
    expect(rupees(190000)).toBe('₹1,900');
    expect(rupees(1234567)).toBe('₹12,345.67');
  });
});
