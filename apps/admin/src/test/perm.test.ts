import { DEFAULTS } from '@uh/shared';
import { can, checkRefund, refundCapPaise, PERMISSIONS } from '@/lib/perm';

describe('role permissions', () => {
  it('lets only uh_* roles in', () => {
    for (const r of ['customer', 'hospital_admin', 'front_desk', 'doctor', 'lab_staff', 'system'] as const) {
      for (const cap of Object.keys(PERMISSIONS) as (keyof typeof PERMISSIONS)[]) expect(can(r, cap)).toBe(false);
    }
    expect(can(null, 'live.view')).toBe(false);
  });

  it('only finance and super approve and pay settlements', () => {
    expect(can('uh_finance', 'settlements.approve')).toBe(true);
    expect(can('uh_super', 'settlements.pay')).toBe(true);
    expect(can('uh_ops', 'settlements.approve')).toBe(false);
    expect(can('uh_support', 'settlements.pay')).toBe(false);
    expect(can('uh_support', 'settlements.view')).toBe(false);
  });

  it('only super manages users and settings', () => {
    for (const r of ['uh_ops', 'uh_support', 'uh_finance'] as const) {
      expect(can(r, 'users.manage')).toBe(false);
      expect(can(r, 'settings.manage')).toBe(false);
    }
    expect(can('uh_super', 'users.manage')).toBe(true);
    expect(can('uh_super', 'settings.manage')).toBe(true);
  });

  it('ops force transitions and reviews partners; support works the inbox', () => {
    expect(can('uh_ops', 'bookings.force')).toBe(true);
    expect(can('uh_support', 'bookings.force')).toBe(false);
    expect(can('uh_finance', 'bookings.force')).toBe(false);
    expect(can('uh_ops', 'partners.review')).toBe(true);
    expect(can('uh_support', 'support.act')).toBe(true);
    expect(can('uh_ops', 'refunds.create')).toBe(false);
  });

  it('super has every capability', () => {
    for (const cap of Object.keys(PERMISSIONS) as (keyof typeof PERMISSIONS)[]) expect(can('uh_super', cap)).toBe(true);
  });
});

describe('refund cap', () => {
  it('caps support at ₹2,000 and leaves finance/super uncapped', () => {
    expect(refundCapPaise('uh_support')).toBe(DEFAULTS.supportAgentRefundCapPaise);
    expect(DEFAULTS.supportAgentRefundCapPaise).toBe(200000);
    expect(refundCapPaise('uh_finance')).toBe(Infinity);
    expect(refundCapPaise('uh_super')).toBe(Infinity);
    expect(refundCapPaise('uh_ops')).toBe(0);
  });

  it('checkRefund enforces cap, refundable amount and role', () => {
    expect(checkRefund('uh_support', 200000, 500000)).toEqual({ ok: true });
    expect(checkRefund('uh_support', 200001, 500000)).toMatchObject({ ok: false, code: 'refund_cap_exceeded' });
    expect(checkRefund('uh_finance', 450000, 500000)).toEqual({ ok: true });
    expect(checkRefund('uh_finance', 500001, 500000)).toMatchObject({ ok: false, code: 'exceeds_refundable' });
    expect(checkRefund('uh_ops', 100, 500000)).toMatchObject({ ok: false, code: 'forbidden' });
    expect(checkRefund('uh_super', 0, 500000)).toMatchObject({ ok: false, code: 'invalid_amount' });
    expect(checkRefund('uh_super', 10.5, 500000)).toMatchObject({ ok: false, code: 'invalid_amount' });
  });
});
