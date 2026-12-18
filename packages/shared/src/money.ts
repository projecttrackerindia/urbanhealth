// All amounts are integer paise. Rounding: half up, per line.
export const DEFAULTS = {
  platformFeePaise: 1900,
  commissionBps: 1000,
  gstOnCommissionBps: 1800,
  tcsBps: 50, // GST s.52 — only on taxable supplies
  tdsBps: 10, // s.194-O — confirm with CA
  supportBotRefundCapPaise: 50000,
  supportAgentRefundCapPaise: 200000,
  fullRefundHours: 4,
  halfRefundHours: 1,
  freeRescheduleHours: 2,
  freeFollowUpDays: 7,
} as const;

export const bps = (amount: number, b: number) => Math.round((amount * b) / 10000);

export type Quote = { feePaise: number; platformFeePaise: number; discountPaise: number; totalPaise: number; freeFollowUp: boolean };

export function quote(feePaise: number, opts: { payMode: 'online' | 'at_clinic'; freeFollowUp?: boolean; discountPaise?: number; platformFeePaise?: number }): Quote {
  if (opts.freeFollowUp) return { feePaise: 0, platformFeePaise: 0, discountPaise: 0, totalPaise: 0, freeFollowUp: true };
  const platform = opts.payMode === 'online' ? (opts.platformFeePaise ?? DEFAULTS.platformFeePaise) : 0;
  const discount = Math.min(opts.discountPaise ?? 0, feePaise);
  return { feePaise, platformFeePaise: platform, discountPaise: discount, totalPaise: feePaise - discount + platform, freeFollowUp: false };
}

export type Split = { gross: number; commission: number; gstOnCommission: number; tcs: number; tds: number; partnerNet: number };

/** What the hospital receives for one booking's fee. */
export function partnerSplit(feePaise: number, o: { commissionBps?: number; taxable?: boolean; tdsBps?: number } = {}): Split {
  const commission = bps(feePaise, o.commissionBps ?? DEFAULTS.commissionBps);
  const gstOnCommission = bps(commission, DEFAULTS.gstOnCommissionBps);
  const tcs = o.taxable ? bps(feePaise, DEFAULTS.tcsBps) : 0;
  const tds = bps(feePaise, o.tdsBps ?? DEFAULTS.tdsBps);
  return { gross: feePaise, commission, gstOnCommission, tcs, tds, partnerNet: feePaise - commission - gstOnCommission - tcs - tds };
}

export type RefundDecision = { refundPaise: number; percent: 0 | 50 | 100; includesPlatformFee: boolean; rule: string };

export type RefundWindows = { fullRefundHours?: number; halfRefundHours?: number };

/** Refund for a cancellation. `by` = who cancelled. `windows` (optional) overrides the default 4 h / 1 h windows, e.g. from admin settings. */
export function refundFor(q: { feePaise: number; platformFeePaise: number; discountPaise: number }, startsAt: Date, now: Date, by: 'patient' | 'clinic' | 'urban_health', windows: RefundWindows = {}): RefundDecision {
  const paidFee = q.feePaise - q.discountPaise;
  if (by !== 'patient') return { refundPaise: paidFee + q.platformFeePaise, percent: 100, includesPlatformFee: true, rule: 'clinic_cancel_full' };
  const full = windows.fullRefundHours ?? DEFAULTS.fullRefundHours;
  const half = windows.halfRefundHours ?? DEFAULTS.halfRefundHours;
  const hours = (startsAt.getTime() - now.getTime()) / 3_600_000;
  // Rule names keep their historical spelling; they describe the default windows.
  if (hours >= full) return { refundPaise: paidFee, percent: 100, includesPlatformFee: false, rule: 'patient_4h_plus' };
  if (hours >= half) return { refundPaise: Math.round(paidFee / 2), percent: 50, includesPlatformFee: false, rule: 'patient_1_to_4h' };
  return { refundPaise: 0, percent: 0, includesPlatformFee: false, rule: 'patient_under_1h' };
}

export const rupees = (p: number) => '₹' + (p / 100).toLocaleString('en-IN', { minimumFractionDigits: p % 100 ? 2 : 0, maximumFractionDigits: 2 });
