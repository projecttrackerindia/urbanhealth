// Role-based permissions for the admin console (contract §2, §6).
// The API enforces the same rules; the UI uses this to hide/disable actions.
import { DEFAULTS, UH_ROLES, type Role } from '@uh/shared';
import type { UhRole } from '@/api/types';

export type Capability =
  | 'live.view'
  | 'bookings.view' | 'bookings.export' | 'bookings.force'
  | 'refunds.view' | 'refunds.create'
  | 'support.view' | 'support.act'
  | 'partners.view' | 'partners.review' | 'partners.commission'
  | 'settlements.view' | 'settlements.run' | 'settlements.approve' | 'settlements.pay' | 'settlements.tax'
  | 'diet.view' | 'diet.manage'
  | 'users.manage' | 'settings.view' | 'settings.manage'
  | 'audit.view';

const ALL: UhRole[] = ['uh_ops', 'uh_support', 'uh_finance', 'uh_super'];

export const PERMISSIONS: Record<Capability, UhRole[]> = {
  'live.view': ALL,
  'bookings.view': ALL,
  'bookings.export': ['uh_ops', 'uh_finance', 'uh_super'],
  'bookings.force': ['uh_ops', 'uh_super'],
  'refunds.view': ALL,
  'refunds.create': ['uh_support', 'uh_finance', 'uh_super'],
  'support.view': ['uh_ops', 'uh_support', 'uh_super'],
  'support.act': ['uh_support', 'uh_super'],
  'partners.view': ['uh_ops', 'uh_finance', 'uh_super'],
  'partners.review': ['uh_ops', 'uh_super'],
  'partners.commission': ['uh_finance', 'uh_super'],
  'settlements.view': ['uh_finance', 'uh_super'],
  'settlements.run': ['uh_finance', 'uh_super'],
  'settlements.approve': ['uh_finance', 'uh_super'],
  'settlements.pay': ['uh_finance', 'uh_super'],
  'settlements.tax': ['uh_finance', 'uh_super'],
  'diet.view': ['uh_ops', 'uh_super'],
  'diet.manage': ['uh_ops', 'uh_super'],
  'users.manage': ['uh_super'],
  'settings.view': ['uh_super'],
  'settings.manage': ['uh_super'],
  'audit.view': ['uh_ops', 'uh_finance', 'uh_super'],
};

export const isUhRole = (r: Role | string | null | undefined): r is UhRole => !!r && (UH_ROLES as string[]).includes(r);

export function can(role: Role | null | undefined, cap: Capability): boolean {
  return isUhRole(role) && PERMISSIONS[cap].includes(role);
}

/** Largest single refund a role may issue. Support agents are capped (₹2,000); finance and super are not. */
export function refundCapPaise(role: Role | null | undefined, supportCap: number = DEFAULTS.supportAgentRefundCapPaise): number {
  if (role === 'uh_finance' || role === 'uh_super') return Number.POSITIVE_INFINITY;
  if (role === 'uh_support') return supportCap;
  return 0;
}

export type RefundCheck = { ok: true } | { ok: false; code: 'forbidden' | 'refund_cap_exceeded' | 'exceeds_refundable' | 'invalid_amount'; message: string };

export function checkRefund(role: Role | null | undefined, amountPaise: number, refundablePaise: number, supportCap?: number): RefundCheck {
  if (!can(role, 'refunds.create')) return { ok: false, code: 'forbidden', message: 'Your role cannot issue refunds.' };
  if (!Number.isInteger(amountPaise) || amountPaise <= 0) return { ok: false, code: 'invalid_amount', message: 'Enter an amount above ₹0.' };
  if (amountPaise > refundablePaise) return { ok: false, code: 'exceeds_refundable', message: 'Amount is more than what is left to refund on this booking.' };
  const cap = refundCapPaise(role, supportCap);
  if (amountPaise > cap) return { ok: false, code: 'refund_cap_exceeded', message: `Support can refund up to ₹${(cap / 100).toLocaleString('en-IN')}. Ask finance for larger refunds.` };
  return { ok: true };
}

export const ROLE_LABEL: Record<UhRole, string> = {
  uh_ops: 'Operations',
  uh_support: 'Support',
  uh_finance: 'Finance',
  uh_super: 'Super admin',
};

/** Minimum length of a reason on audited writes. */
export const MIN_REASON = 5;
export const reasonOk = (r: string | null | undefined) => !!r && r.trim().length >= MIN_REASON;
