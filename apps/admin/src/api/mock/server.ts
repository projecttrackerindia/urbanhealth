// In-memory fake of services/api for the admin routes (contract §3, §7). Obeys the shared state
// machine (canTransition), money rules (refundFor, partnerSplit via settlementLine) and role caps.
import { BOOKING_STATUSES, BOOKING_TYPES, TERMINAL, canTransition, refundFor, rupees, type BookingStatus, type Role } from '@uh/shared';
import type {
  AuditEntry, Booking, BookingDetail, BookingRow, DietVideo, LiveAlert, LiveSnapshot, PartnerDetail, PartnerRow, PlatformSettings,
  Refund, SettlementPeriod, SupportThreadDetail, SupportThreadRow, ThreadStatus, UhRole, User, DocKind,
} from '../types';
import type { Transport, TransportReq } from '../client';
import { RULE_TEXT, assignInvoice, buildSettlements, createDb, type DB, type Thread } from './seed';
import { can, checkRefund, isUhRole, reasonOk, type Capability, MIN_REASON } from '@/lib/perm';
import { forceTargets, isInProgress } from '@/lib/booking';
import { sumTotals } from '@/lib/settlement';
import { toCsv, paiseToDecimal } from '@/lib/csv';
import { addDaysYmd, istDate, mondayOf, fmtDateTime } from '@/lib/time';

class HttpErr extends Error {
  constructor(public status: number, public code: string, message: string, public field?: string) { super(message); }
}
type Ctx = { params: Record<string, string>; query: Record<string, string>; body: any; user: User | null; db: DB };
type Handler = (c: Ctx) => unknown;

export const COOKIE_KEY = 'uh_admin_mock_refresh';
const cookie = {
  get: () => (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(COOKIE_KEY) : memCookie),
  set: (v: string | null) => {
    if (typeof sessionStorage !== 'undefined') { if (v) sessionStorage.setItem(COOKIE_KEY, v); else sessionStorage.removeItem(COOKIE_KEY); }
    memCookie = v;
  },
};
let memCookie: string | null = null;

const SLA_FIRST_RESPONSE_MIN = 15;
const SLA_REPLY_MIN = 30;
const REQUIRED_DOCS = (type: string, id: string): DocKind[] => {
  const k: DocKind[] = ['clinical_establishment', 'gst', 'pan', 'cancelled_cheque', 'agreement'];
  if (type === 'lab' || id === 'hsp_periyar' || id === 'hsp_indira') k.push('lab_accreditation');
  return k;
};

export function createMockServer(db: DB = createDb()) {
  const now = () => db.now();
  const nid = (p: string) => `${p}_${(db.seq++).toString(36)}m`;
  const iso = () => now().toISOString();

  // ---------- helpers
  const need = (u: User | null, cap: Capability) => {
    if (!u) throw new HttpErr(401, 'unauthorized', 'Sign in again.');
    if (!can(u.role, cap)) throw new HttpErr(403, 'forbidden', 'Your role does not allow this action.');
    return u;
  };
  const requireReason = (r: unknown, field = 'reason') => {
    if (typeof r !== 'string' || !reasonOk(r)) throw new HttpErr(400, 'reason_required', `Give a reason of at least ${MIN_REASON} characters. It is saved in the audit log.`, field);
    return r.trim();
  };
  const audit = (u: User, action: string, entity: string, entityId: string, before: unknown, after: unknown, reason: string | null = null) => {
    const e: AuditEntry = { id: nid('aud'), actorUserId: u.id, actorName: u.name, actorRole: u.role, action, entity, entityId, before, after, reason, ip: '127.0.0.1', at: iso() };
    db.audit.unshift(e);
  };
  const page = <T,>(items: T[], q: Record<string, string>) => {
    const limit = Math.min(100, Math.max(1, Number(q.limit) || 25));
    const off = q.cursor ? Number(atob(q.cursor).replace('o:', '')) || 0 : 0;
    const slice = items.slice(off, off + limit);
    return { items: slice, nextCursor: off + limit < items.length ? btoa(`o:${off + limit}`) : null, total: items.length };
  };
  const findBooking = (id: string) => {
    const b = db.bookings.find((x) => x.id === id || x.code.toLowerCase() === id.toLowerCase());
    if (!b) throw new HttpErr(404, 'not_found', 'Booking not found.');
    return b;
  };
  const row = (b: DB['bookings'][number]): BookingRow => ({
    id: b.id, code: b.code, type: b.type, mode: b.mode, status: b.status, patientName: b.patientName, customerPhone: b.customerPhone,
    hospitalId: b.hospitalId, hospitalName: b.hospitalName, providerName: b.providerName, labTestNames: b.labTestNames, startsAt: b.startsAt, endsAt: b.endsAt,
    payMode: b.payMode, paymentStatus: b.paymentStatus, paymentMethod: b.paymentMethod, totalPaise: b.totalPaise, createdAt: b.createdAt,
  });
  const refundable = (bookingId: string) => {
    const captured = db.payments.filter((p) => p.bookingId === bookingId && ['captured', 'refunded', 'partially_refunded'].includes(p.status)).reduce((a, p) => a + p.amountPaise, 0);
    const refunded = db.refunds.filter((r) => r.bookingId === bookingId && r.status !== 'failed').reduce((a, r) => a + r.amountPaise, 0);
    return Math.max(0, captured - refunded);
  };
  const syncPayment = (b: DB['bookings'][number]) => {
    const p = db.payments.find((x) => x.bookingId === b.id && ['captured', 'refunded', 'partially_refunded'].includes(x.status));
    if (!p) return;
    const left = refundable(b.id);
    p.status = left === 0 ? 'refunded' : left < p.amountPaise ? 'partially_refunded' : 'captured';
    b.paymentStatus = p.status;
  };
  const issueRefund = (u: User | { id: string; name: string; role: Role }, b: DB['bookings'][number], amountPaise: number, reason: string, status: Refund['status'] = 'pending'): Refund => {
    const p = db.payments.find((x) => x.bookingId === b.id && ['captured', 'partially_refunded', 'refunded'].includes(x.status))!;
    const r: Refund = {
      id: nid('rfd'), paymentId: p.id, bookingId: b.id, bookingCode: b.code, hospitalName: b.hospitalName, patientName: b.patientName, amountPaise, reason,
      initiatedBy: { id: u.id, name: u.name, role: u.role }, status, gatewayRefundId: `rfnd_${Math.random().toString(36).slice(2, 12)}`, utr: null, createdAt: iso(),
    };
    db.refunds.unshift(r);
    syncPayment(b);
    db.notifications.push({ id: nid('ntf'), userId: b.customerId, bookingId: b.id, kind: 'refund_sent', title: 'Refund started', body: `${rupees(amountPaise)} is on its way to your original payment method.`, channel: 'whatsapp', sentAt: iso(), readAt: null });
    return r;
  };
  const detail = (b: DB['bookings'][number]): BookingDetail => {
    const pat = db.patients.find((p) => p.id === b.patientId)!;
    const cust = db.users.find((u) => u.id === b.customerId)!;
    const { labTestIds: _l, taxable: _t, ...booking } = b;
    return {
      booking: booking as Booking,
      patient: { id: pat.id, name: pat.name, relation: pat.relation, gender: pat.gender, dob: pat.dob },
      customer: { id: cust.id, name: cust.name, phone: cust.phone, email: cust.email },
      events: db.events.filter((e) => e.bookingId === b.id).sort((x, y) => x.at.localeCompare(y.at)),
      payments: db.payments.filter((p) => p.bookingId === b.id),
      refunds: db.refunds.filter((r) => r.bookingId === b.id),
      notifications: db.notifications.filter((n) => n.bookingId === b.id).sort((x, y) => (x.sentAt ?? '').localeCompare(y.sentAt ?? '')).map(({ bookingId: _b, ...n }) => n),
      refundablePaise: refundable(b.id),
    };
  };
  const clinicCancels7d = (hospitalId: string) => {
    const since = new Date(now().getTime() - 7 * 86_400_000).toISOString();
    const cleared = db.reviewClearedAt[hospitalId];
    return db.events.filter((e) => e.to === 'cancelled_by_clinic' && e.at >= since && (!cleared || e.at > cleared) && db.bookings.find((b) => b.id === e.bookingId)?.hospitalId === hospitalId);
  };
  const reviewFlag = (hospitalId: string) => clinicCancels7d(hospitalId).length >= 3;
  const slaDue = (t: Thread): string | null => {
    if (t.status === 'waiting_human' && t.waitingSince) return new Date(new Date(t.waitingSince).getTime() + SLA_FIRST_RESPONSE_MIN * 60_000).toISOString();
    if (t.status === 'with_human') {
      const msgs = db.messages.filter((m) => m.threadId === t.id && m.from !== 'system');
      const last = msgs[msgs.length - 1];
      if (last?.from === 'user') return new Date(new Date(last.at).getTime() + SLA_REPLY_MIN * 60_000).toISOString();
    }
    return null;
  };
  const threadRow = (t: Thread): SupportThreadRow => { const { botSummary: _b, resolvedNote: _r, ...r } = t; return { ...r, slaDueAt: slaDue(t) }; };
  const threadDetail = (t: Thread): SupportThreadDetail => {
    const b = t.bookingId ? db.bookings.find((x) => x.id === t.bookingId) : null;
    return {
      thread: threadRow(t),
      messages: db.messages.filter((m) => m.threadId === t.id).sort((x, y) => x.at.localeCompare(y.at)),
      botSummary: t.botSummary,
      booking: b ? { id: b.id, code: b.code, status: b.status, type: b.type, mode: b.mode, startsAt: b.startsAt, hospitalName: b.hospitalName, providerName: b.providerName, totalPaise: b.totalPaise, refundablePaise: refundable(b.id) } : null,
    };
  };
  const findThread = (id: string) => { const t = db.threads.find((x) => x.id === id); if (!t) throw new HttpErr(404, 'not_found', 'Thread not found.'); return t; };
  const partnerDetail = (id: string): PartnerDetail => {
    const h = db.hospitals.find((x) => x.id === id);
    if (!h) throw new HttpErr(404, 'not_found', 'Partner not found.');
    const docs = db.documents.filter((d) => d.hospitalId === id);
    const since30 = new Date(now().getTime() - 30 * 86_400_000).toISOString();
    const b30 = db.bookings.filter((b) => b.hospitalId === id && b.startsAt >= since30);
    const blockers: string[] = [];
    for (const k of REQUIRED_DOCS(h.type, h.id)) {
      const d = docs.find((x) => x.kind === k);
      if (!d) blockers.push(`${k.replace(/_/g, ' ')} not uploaded`);
      else if (d.status !== 'verified') blockers.push(`${k.replace(/_/g, ' ')} ${d.status === 'rejected' ? 'rejected' : 'not verified'}`);
    }
    if (!h.bankAccountRef) blockers.push('payout account not linked');
    if (!h.gstin) blockers.push('GSTIN missing');
    if (h.status === 'live') blockers.length = 0;
    const cc = clinicCancels7d(id);
    return {
      hospital: h, documents: docs, branches: db.branches.filter((b) => b.hospitalId === id), reviewFlag: cc.length >= 3, clinicCancellations7d: cc.length,
      recentClinicCancellations: cc.map((e) => ({ bookingId: e.bookingId, code: db.bookings.find((b) => b.id === e.bookingId)!.code, at: e.at, reason: e.reason })),
      providers: db.providers.filter((p) => p.hospitalId === id).map((p) => ({ id: p.id, name: p.name, kind: p.kind, status: p.status })),
      stats: { bookings30d: b30.length, completed30d: b30.filter((b) => b.status === 'completed' || b.status === 'report_ready').length, gross30dPaise: b30.filter((b) => b.status === 'completed' || b.status === 'report_ready').reduce((a, b) => a + b.feePaise, 0) },
      goLiveBlockers: blockers,
    };
  };
  const periodsList = () => {
    const set = new Map<string, string>();
    for (const s of db.settlements) set.set(s.periodFrom, s.periodTo);
    const thisMon = mondayOf(istDate(now()));
    const prev = addDaysYmd(thisMon, -7);
    set.set(prev, addDaysYmd(prev, 6));
    return [...set.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([periodFrom, periodTo]) => ({ periodFrom, periodTo }));
  };
  const settlementPeriod = (from?: string): SettlementPeriod => {
    const periods = periodsList();
    const p = periods.find((x) => x.periodFrom === from) ?? periods[0];
    const items = db.settlements.filter((s) => s.periodFrom === p.periodFrom).sort((a, b) => a.hospitalName.localeCompare(b.hospitalName));
    return { ...p, items, totals: sumTotals(items), periods };
  };
  const findSettlement = (id: string) => { const s = db.settlements.find((x) => x.id === id); if (!s) throw new HttpErr(404, 'not_found', 'Settlement not found.'); return s; };
  const filterBookings = (q: Record<string, string>) => {
    let list = [...db.bookings];
    if (q.q) {
      const s = q.q.trim().toLowerCase();
      const digits = s.replace(/\D/g, '');
      list = list.filter((b) => b.code.toLowerCase().includes(s) || b.patientName.toLowerCase().includes(s) || (digits.length >= 4 && b.customerPhone.replace(/\D/g, '').includes(digits)) || b.id === q.q);
    }
    if (q.hospital) list = list.filter((b) => b.hospitalId === q.hospital);
    if (q.type) list = list.filter((b) => b.type === q.type);
    if (q.status) list = list.filter((b) => b.status === q.status);
    if (q.date) list = list.filter((b) => istDate(b.startsAt) === q.date);
    return list.sort((a, b) => b.startsAt.localeCompare(a.startsAt));
  };

  // ---------- routes
  const routes: [string, RegExp, Handler][] = [];
  const on = (m: string, p: string, h: Handler) => routes.push([m, new RegExp('^' + p.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), h]);

  // auth
  on('POST', '/auth/otp/send', ({ body }) => {
    const raw = String(body?.target ?? '').trim();
    const channel = body?.channel === 'email' ? 'email' : 'whatsapp';
    const isEmail = raw.includes('@');
    const target = isEmail ? raw.toLowerCase() : normPhone(raw);
    if (isEmail ? !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target) : !/^\+91[6-9]\d{9}$/.test(target)) throw new HttpErr(400, 'validation_error', isEmail ? 'Enter a valid email address.' : 'Enter a valid 10-digit Indian mobile number.', 'target');
    if (isEmail && channel === 'whatsapp') throw new HttpErr(400, 'validation_error', 'WhatsApp codes need a phone number.', 'channel');
    const t = now().getTime();
    const recent = db.otpSends.filter((s) => s.target === target && t - s.at < 3_600_000);
    const last = recent[recent.length - 1];
    if (last && t - last.at < 30_000) throw new HttpErr(429, 'resend_too_soon', `Wait ${Math.ceil((30_000 - (t - last.at)) / 1000)} seconds before asking for a new code.`);
    if (recent.length >= 5) throw new HttpErr(429, 'rate_limited', 'Too many codes asked for this hour. Try again later.');
    if (channel === 'whatsapp' && target.endsWith('0000')) throw new HttpErr(502, 'channel_failed', 'WhatsApp could not deliver the code. Get it by email instead.');
    db.otpSends.push({ target, at: t });
    const ch = { id: nid('otp'), target, channel, code: '123456', attempts: 0, expiresAt: t + 5 * 60_000, consumedAt: null, sentAt: t, lockedAt: null } as const;
    db.otps.push({ ...ch });
    const u = db.users.find((x) => x.email === target || x.phone === target);
    const masked = channel === 'email' ? maskEmail(isEmail ? target : u?.email ?? 'your email') : `+91 ••••• ${target.slice(-5)}`;
    if (channel === 'email' && !isEmail && !u?.email) throw new HttpErr(400, 'no_email', 'No email on this account. Use WhatsApp instead.');
    return { challengeId: ch.id, channel, resendInSec: 30, expiresInSec: 300, maskedTarget: masked };
  });
  on('POST', '/auth/otp/verify', ({ body }) => {
    const ch = db.otps.find((o) => o.id === body?.challengeId);
    if (!ch || ch.consumedAt) throw new HttpErr(400, 'invalid_challenge', 'This code has expired. Ask for a new one.');
    if (ch.lockedAt || ch.attempts >= 5) throw new HttpErr(429, 'too_many_attempts', 'Too many wrong codes. Ask for a new code.');
    if (now().getTime() > ch.expiresAt) throw new HttpErr(400, 'code_expired', 'This code has expired. Ask for a new one.');
    if (String(body?.code ?? '') !== ch.code) {
      ch.attempts += 1;
      if (ch.attempts >= 5) { ch.lockedAt = now().getTime(); throw new HttpErr(429, 'too_many_attempts', 'Too many wrong codes. Ask for a new code.'); }
      throw new HttpErr(400, 'invalid_code', `That code is not right. ${5 - ch.attempts} ${5 - ch.attempts === 1 ? 'try' : 'tries'} left.`, 'code');
    }
    ch.consumedAt = now().getTime();
    let user = db.users.find((u) => u.email === ch.target || u.phone === ch.target);
    let isNew = false;
    if (!user) {
      user = { id: nid('cus'), name: '', email: ch.target.includes('@') ? ch.target : null, phone: ch.target.includes('@') ? null : ch.target, role: 'customer', hospitalId: null, status: 'active', createdAt: iso() };
      db.users.push(user); isNew = true;
    }
    if (user.status === 'disabled') throw new HttpErr(403, 'account_disabled', 'This account is disabled. Ask a super admin.');
    const sid = nid('ses');
    const refresh = `r.${user.id}.${sid}`;
    db.sessions.set(sid, { userId: user.id, refresh, revoked: false });
    cookie.set(refresh);
    user.lastActiveAt = iso();
    return { access: `m.${sid}`, refresh, user, isNew };
  });
  on('POST', '/auth/refresh', () => {
    const c = cookie.get();
    if (!c) throw new HttpErr(401, 'unauthorized', 'Not signed in.');
    const [, userId] = c.split('.');
    const user = db.users.find((u) => u.id === userId);
    const existing = [...db.sessions.entries()].find(([, s]) => s.refresh === c);
    if (!user || user.status === 'disabled' || existing?.[1].revoked) { cookie.set(null); throw new HttpErr(401, 'unauthorized', 'Session ended. Sign in again.'); }
    const sid = nid('ses');
    const refresh = `r.${user.id}.${sid}`;
    if (existing) existing[1].revoked = true; // rotate
    db.sessions.set(sid, { userId: user.id, refresh, revoked: false });
    cookie.set(refresh);
    return { access: `m.${sid}`, user };
  });
  on('POST', '/auth/logout', ({ user }) => {
    for (const s of db.sessions.values()) if (user && s.userId === user.id) s.revoked = true;
    cookie.set(null);
    return { ok: true };
  });
  on('GET', '/me', ({ user }) => { if (!user) throw new HttpErr(401, 'unauthorized', 'Sign in again.'); return user; });

  // live
  on('GET', '/admin/live', ({ user }): LiveSnapshot => {
    need(user, 'live.view');
    const today = istDate(now());
    const todays = db.bookings.filter((b) => istDate(b.startsAt) === today);
    const nowMs = now().getTime();
    const alerts: LiveAlert[] = [];
    for (const b of db.bookings) {
      if (b.status === 'waiting_room' && new Date(b.startsAt).getTime() < nowMs - 2 * 60_000) {
        const min = Math.round((nowMs - new Date(b.startsAt).getTime()) / 60_000);
        alerts.push({ id: `late_${b.id}`, kind: 'doctor_late', severity: min >= 10 ? 'high' : 'medium', title: `${b.code} · ${b.providerName} not in the call`, detail: `Patient ${b.patientName} is waiting · auto-cancels with full refund at 15 min`, at: b.startsAt, bookingId: b.id, minutes: min });
      }
      if (b.status === 'checked_in' && b.type !== 'lab' && new Date(b.startsAt).getTime() < nowMs - 20 * 60_000) {
        const min = Math.round((nowMs - new Date(b.startsAt).getTime()) / 60_000);
        alerts.push({ id: `wait_${b.id}`, kind: 'doctor_late', severity: 'medium', title: `${b.code} · patient waiting ${min} min`, detail: `${b.hospitalName} · ${b.providerName}`, at: b.startsAt, bookingId: b.id, minutes: min });
      }
    }
    for (const b of todays.filter((x) => x.status === 'payment_failed')) {
      const ev = db.events.filter((e) => e.bookingId === b.id).pop();
      alerts.push({ id: `pf_${b.id}`, kind: 'payment_failed', severity: 'medium', title: `${b.code} · payment failed`, detail: `${b.patientName} · ${rupees(b.totalPaise)} · ${b.paymentMethod ?? 'UPI'}`, at: ev?.at ?? b.createdAt, bookingId: b.id });
    }
    const since24 = new Date(nowMs - 86_400_000).toISOString();
    for (const e of db.events.filter((x) => x.to === 'cancelled_by_clinic' && x.at >= since24)) {
      const b = db.bookings.find((x) => x.id === e.bookingId)!;
      alerts.push({ id: `cc_${b.id}`, kind: 'clinic_cancellation', severity: 'high', title: `${b.code} · cancelled by ${b.hospitalName}`, detail: e.reason ?? 'No reason given', at: e.at, bookingId: b.id, hospitalId: b.hospitalId });
    }
    for (const h of db.hospitals) if (reviewFlag(h.id)) alerts.push({ id: `rv_${h.id}`, kind: 'review_flag', severity: 'high', title: `${h.name} under review`, detail: `${clinicCancels7d(h.id).length} clinic cancellations in 7 days`, at: clinicCancels7d(h.id).slice(-1)[0]?.at ?? iso(), hospitalId: h.id });
    for (const t of db.threads) {
      const due = slaDue(t);
      if (due && due < iso()) alerts.push({ id: `sla_${t.id}`, kind: 'support_sla', severity: 'medium', title: `${t.userName} · waiting for support`, detail: t.subject, at: t.waitingSince ?? t.lastMessageAt, threadId: t.id, minutes: Math.round((nowMs - new Date(due).getTime()) / 60_000) });
    }
    alerts.sort((a, b) => (a.severity === b.severity ? a.at.localeCompare(b.at) : a.severity === 'high' ? -1 : 1));
    const stages: [string, BookingStatus[]][] = [
      ['Unpaid', ['pending_payment']], ['Confirmed', ['confirmed']], ['Arrived', ['checked_in', 'waiting_room']],
      ['In consult', ['with_doctor', 'in_call']], ['Lab running', ['collector_assigned', 'collector_on_way', 'collector_arrived', 'sample_collected', 'processing']],
      ['Done', ['completed', 'report_ready']],
    ];
    const handed = db.messages.filter((m) => m.from === 'system' && m.body.startsWith('Handed') && istDate(m.at) === today).length;
    return {
      at: iso(),
      counts: {
        today: todays.length, inProgress: todays.filter((b) => isInProgress(b.status)).length, needAttention: alerts.length,
        completedToday: todays.filter((b) => b.status === 'completed' || b.status === 'report_ready').length,
        cancelledToday: todays.filter((b) => b.status === 'cancelled_by_clinic' || b.status === 'cancelled_by_patient').length,
        noShowToday: todays.filter((b) => b.status === 'no_show').length,
        cancelledByPatientToday: todays.filter((b) => b.status === 'cancelled_by_patient').length,
        cancelledByClinicToday: todays.filter((b) => b.status === 'cancelled_by_clinic').length,
        grossTodayPaise: todays.filter((b) => b.paymentStatus === 'captured' || b.paymentStatus === 'partially_refunded' || b.status === 'completed').reduce((a, b) => a + b.totalPaise, 0),
      },
      byStage: stages.map(([stage, ss]) => ({ stage, count: todays.filter((b) => ss.includes(b.status)).length })),
      alerts,
      support: {
        waitingHuman: db.threads.filter((t) => t.status === 'waiting_human').length, withHuman: db.threads.filter((t) => t.status === 'with_human').length,
        botResolvedToday: 38, handedOffToday: handed,
      },
      partners: {
        live: db.hospitals.filter((h) => h.status === 'live').length, inReview: db.hospitals.filter((h) => h.status === 'in_review').length,
        paused: db.hospitals.filter((h) => h.status === 'paused').length, reviewFlags: db.hospitals.filter((h) => reviewFlag(h.id)).length,
        providersOnShift: db.providers.filter((p) => p.status === 'active' && db.hospitals.find((h) => h.id === p.hospitalId)?.status === 'live').length,
      },
    };
  });

  // bookings
  on('GET', '/admin/bookings', ({ user, query }) => {
    need(user, 'bookings.view');
    if (query.status && !(BOOKING_STATUSES as readonly string[]).includes(query.status)) throw new HttpErr(400, 'validation_error', 'Unknown status.', 'status');
    if (query.type && !(BOOKING_TYPES as readonly string[]).includes(query.type)) throw new HttpErr(400, 'validation_error', 'Unknown type.', 'type');
    return page(filterBookings(query).map(row), query);
  });
  on('GET', '/admin/bookings/export.csv', ({ user, query }) => {
    need(user, 'bookings.export');
    const list = filterBookings(query);
    return toCsv(
      ['code', 'type', 'mode', 'status', 'patient', 'phone', 'hospital', 'doctor_or_test', 'starts_at_ist', 'pay_mode', 'payment_status', 'total_inr'],
      list.map((b) => [b.code, b.type, b.mode, b.status, b.patientName, b.customerPhone, b.hospitalName, b.providerName ?? b.labTestNames.join(' + '), fmtDateTime(b.startsAt), b.payMode, b.paymentStatus ?? '', paiseToDecimal(b.totalPaise)]),
    );
  });
  on('GET', '/admin/bookings/:id', ({ user, params }) => { need(user, 'bookings.view'); return detail(findBooking(params.id)); });
  on('POST', '/admin/bookings/:id/transition', ({ user, params, body }) => {
    const u = need(user, 'bookings.force');
    const b = findBooking(params.id);
    const reason = requireReason(body?.reason);
    const to = body?.to as BookingStatus;
    if (!(BOOKING_STATUSES as readonly string[]).includes(to)) throw new HttpErr(400, 'validation_error', 'Unknown status.', 'to');
    const chk = canTransition(b.type, b.mode, b.status, to, u.role);
    if (!chk.ok || !forceTargets(b.type, b.mode, b.status).includes(to)) throw new HttpErr(409, chk.ok ? 'invalid_transition' : chk.code, TERMINAL.includes(b.status) ? 'This booking is closed and cannot change.' : 'This status is not part of this booking’s flow.');
    const from = b.status;
    db.events.push({ id: nid('evt'), bookingId: b.id, from, to, actorUserId: u.id, actorName: u.name, actorRole: u.role, reason, at: iso() });
    b.status = to;
    if (to === 'cancelled_by_clinic' || to === 'cancelled_by_patient') { b.cancelReason = reason; b.cancelledBy = u.role; }
    if (to === 'cancelled_by_clinic') {
      // Clinic / Urban Health cancellations refund 100% incl. platform fee (contract §6).
      const dec = refundFor(b, new Date(b.startsAt), now(), 'urban_health');
      const amt = Math.min(dec.refundPaise, refundable(b.id));
      if (amt > 0) issueRefund({ id: 'system', name: 'System', role: 'system' }, b, amt, `Policy: ${RULE_TEXT[dec.rule] ?? dec.rule} (forced by ${u.name})`);
      db.notifications.push({ id: nid('ntf'), userId: b.customerId, bookingId: b.id, kind: 'cancelled_by_clinic', title: 'Booking cancelled', body: `${b.code} was cancelled. You get a full refund and the next free slot.`, channel: 'whatsapp', sentAt: iso(), readAt: null });
    }
    if (to === 'payment_failed') { const p = db.payments.find((x) => x.bookingId === b.id); if (p && p.status === 'created') { p.status = 'failed'; b.paymentStatus = 'failed'; } }
    audit(u, 'booking.force_transition', 'booking', b.id, { status: from }, { status: to }, reason);
    return detail(b);
  });

  // refunds
  on('GET', '/admin/refunds', ({ user, query }) => {
    need(user, 'refunds.view');
    let list = [...db.refunds].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (query.status) list = list.filter((r) => r.status === query.status);
    if (query.q) { const s = query.q.toLowerCase(); list = list.filter((r) => r.bookingCode.toLowerCase().includes(s) || r.patientName.toLowerCase().includes(s) || (r.utr ?? '').toLowerCase().includes(s)); }
    return page(list, query);
  });
  on('POST', '/admin/refunds', ({ user, body }) => {
    if (!user) throw new HttpErr(401, 'unauthorized', 'Sign in again.');
    const b = findBooking(String(body?.bookingId ?? ''));
    const reason = requireReason(body?.reason);
    const amount = Number(body?.amountPaise);
    const chk = checkRefund(user.role, amount, refundable(b.id), db.settings.support_refund_cap_paise);
    if (!chk.ok) throw new HttpErr(chk.code === 'forbidden' ? 403 : 422, chk.code, chk.message, 'amountPaise');
    const r = issueRefund(user, b, amount, reason);
    if (body?.threadId) {
      const t = db.threads.find((x) => x.id === body.threadId);
      if (t) db.messages.push({ id: nid('msg'), threadId: t.id, from: 'system', body: `Refund of ${rupees(amount)} started by ${user.name}`, meta: { refundId: r.id }, at: iso(), authorName: 'System' });
    }
    audit(user, 'refund.create', 'booking', b.id, { refundablePaise: refundable(b.id) + amount }, { refundId: r.id, amountPaise: amount }, reason);
    return r;
  });

  // support
  on('GET', '/admin/support/threads', ({ user, query }) => {
    const u = need(user, 'support.view');
    const counts = { bot: 0, waiting_human: 0, with_human: 0, resolved: 0, mine: 0 } as Record<ThreadStatus | 'mine', number>;
    for (const t of db.threads) { counts[t.status] += 1; if (t.assignedTo === u.id && t.status !== 'resolved') counts.mine += 1; }
    let list = [...db.threads];
    if (query.status === 'mine') list = list.filter((t) => t.assignedTo === u.id && t.status !== 'resolved');
    else if (query.status) list = list.filter((t) => t.status === query.status);
    if (query.q) { const s = query.q.toLowerCase(); list = list.filter((t) => t.userName.toLowerCase().includes(s) || (t.bookingCode ?? '').toLowerCase().includes(s) || t.subject.toLowerCase().includes(s)); }
    const prio = { urgent: 0, high: 1, normal: 2, low: 3 };
    list.sort((a, b) => {
      const da = slaDue(a), dbb = slaDue(b);
      if (da && dbb) return da.localeCompare(dbb);
      if (da) return -1; if (dbb) return 1;
      return prio[a.priority] - prio[b.priority] || b.lastMessageAt.localeCompare(a.lastMessageAt);
    });
    return { items: list.map(threadRow), counts };
  });
  on('GET', '/admin/support/threads/:id', ({ user, params }) => { need(user, 'support.view'); return threadDetail(findThread(params.id)); });
  on('POST', '/admin/support/threads/:id/assign', ({ user, params }) => {
    const u = need(user, 'support.act');
    const t = findThread(params.id);
    if (t.status === 'resolved') throw new HttpErr(409, 'invalid_state', 'This conversation is resolved.');
    const before = { assignedTo: t.assignedTo, status: t.status };
    t.assignedTo = u.id; t.assignedToName = u.name; t.status = 'with_human';
    db.messages.push({ id: nid('msg'), threadId: t.id, from: 'system', body: `Assigned to ${u.name}`, meta: null, at: iso(), authorName: 'System' });
    audit(u, 'support.assign', 'support_thread', t.id, before, { assignedTo: u.id, status: t.status });
    return threadDetail(t);
  });
  on('POST', '/admin/support/threads/:id/reply', ({ user, params, body }) => {
    const u = need(user, 'support.act');
    const t = findThread(params.id);
    const text = String(body?.body ?? '').trim();
    if (!text) throw new HttpErr(400, 'validation_error', 'Write a message first.', 'body');
    if (text.length > 2000) throw new HttpErr(400, 'validation_error', 'Keep replies under 2,000 characters.', 'body');
    if (t.status === 'resolved') throw new HttpErr(409, 'invalid_state', 'This conversation is resolved.');
    if (t.assignedTo && t.assignedTo !== u.id && u.role !== 'uh_super') throw new HttpErr(409, 'assigned_elsewhere', `Assigned to ${t.assignedToName}. Ask them or a super admin.`);
    const m = { id: nid('msg'), threadId: t.id, from: 'agent' as const, body: text, meta: null, at: iso(), authorName: u.name };
    db.messages.push(m);
    if (!t.firstResponseAt) t.firstResponseAt = m.at;
    if (!t.assignedTo) { t.assignedTo = u.id; t.assignedToName = u.name; }
    t.status = 'with_human'; t.lastMessage = text; t.lastMessageAt = m.at;
    audit(u, 'support.reply', 'support_thread', t.id, null, { messageId: m.id });
    return m;
  });
  on('POST', '/admin/support/threads/:id/resolve', ({ user, params, body }) => {
    const u = need(user, 'support.act');
    const t = findThread(params.id);
    if (t.status === 'resolved') throw new HttpErr(409, 'invalid_state', 'Already resolved.');
    const before = t.status;
    t.status = 'resolved'; t.resolvedNote = body?.note ? String(body.note) : null;
    db.messages.push({ id: nid('msg'), threadId: t.id, from: 'system', body: `Resolved by ${u.name}${t.resolvedNote ? ` · ${t.resolvedNote}` : ''}`, meta: null, at: iso(), authorName: 'System' });
    audit(u, 'support.resolve', 'support_thread', t.id, { status: before }, { status: 'resolved' }, t.resolvedNote ?? null);
    return threadDetail(t);
  });

  // partners
  on('GET', '/admin/partners', ({ user, query }) => {
    need(user, 'partners.view');
    const rows: PartnerRow[] = db.hospitals.map((h) => {
      const docs = db.documents.filter((d) => d.hospitalId === h.id);
      const since30 = new Date(now().getTime() - 30 * 86_400_000).toISOString();
      return {
        ...h, bankLinked: !!h.bankAccountRef, bankLast4: h.bankAccountRef ? String(1000 + (h.id.length * 731) % 9000) : null, reviewFlag: reviewFlag(h.id), clinicCancellations7d: clinicCancels7d(h.id).length,
        docsVerified: docs.filter((d) => d.status === 'verified').length, docsTotal: REQUIRED_DOCS(h.type, h.id).length,
        providers: db.providers.filter((p) => p.hospitalId === h.id).length, bookings30d: db.bookings.filter((b) => b.hospitalId === h.id && b.startsAt >= since30).length,
      };
    });
    const counts: Record<string, number> = { all: rows.length, review: rows.filter((r) => r.reviewFlag).length };
    for (const r of rows) counts[r.status] = (counts[r.status] ?? 0) + 1;
    let list = rows;
    if (query.status === 'review') list = list.filter((r) => r.reviewFlag);
    else if (query.status) list = list.filter((r) => r.status === query.status);
    if (query.q) { const s = query.q.toLowerCase(); list = list.filter((r) => r.name.toLowerCase().includes(s) || r.city.toLowerCase().includes(s) || r.area.toLowerCase().includes(s)); }
    return { items: list, counts };
  });
  on('GET', '/admin/partners/:id', ({ user, params }) => { need(user, 'partners.view'); return partnerDetail(params.id); });
  // Same paths as services/api: POST /admin/partners/:id/documents/:docId {status, note}
  on('POST', '/admin/partners/:id/documents/:docId', ({ user, params, body }) => {
    const u = need(user, 'partners.review');
    const d = db.documents.find((x) => x.id === params.docId && x.hospitalId === params.id);
    if (!d) throw new HttpErr(404, 'not_found', 'Document not found.');
    if (body?.status !== 'verified' && body?.status !== 'rejected') throw new HttpErr(400, 'validation_error', 'status must be verified or rejected.', 'status');
    const verify = body.status === 'verified';
    const note = verify ? null : requireReason(body?.note, 'note');
    const before = { status: d.status, note: d.note };
    d.status = verify ? 'verified' : 'rejected'; d.note = note;
    audit(u, `document.${d.status}`, 'partner_document', d.id, before, { status: d.status, note }, note);
    return { id: d.id, status: d.status, note: d.note };
  });
  // PATCH /admin/partners/:id {action?, commissionBps?, reason}
  const partnerActs: Record<string, (u: User, id: string, reason: string) => void> = {
    go_live: (u, id, reason) => {
      const det = partnerDetail(id); const h = det.hospital;
      if (h.status !== 'in_review' && h.status !== 'paused') throw new HttpErr(422, 'invalid_partner_state', `Cannot go live from ${h.status}.`);
      if (det.goLiveBlockers.length && h.status !== 'paused') throw new HttpErr(422, 'not_ready', `Cannot go live yet: ${det.goLiveBlockers.join(', ')}.`);
      const before = h.status; h.status = 'live';
      audit(u, 'partner.go_live', 'hospital', h.id, { status: before }, { status: 'live' }, reason);
    },
    resume: (u, id, reason) => {
      const h = partnerDetail(id).hospital;
      if (h.status !== 'paused') throw new HttpErr(422, 'invalid_partner_state', 'Only paused partners can resume.');
      h.status = 'live';
      audit(u, 'partner.resume', 'hospital', h.id, { status: 'paused' }, { status: 'live' }, reason);
    },
    pause: (u, id, reason) => {
      const h = partnerDetail(id).hospital;
      if (h.status !== 'live') throw new HttpErr(422, 'invalid_partner_state', 'Only live partners can be paused.');
      h.status = 'paused';
      audit(u, 'partner.pause', 'hospital', h.id, { status: 'live' }, { status: 'paused' }, reason);
    },
    reject: (u, id, reason) => {
      const h = partnerDetail(id).hospital;
      if (h.status !== 'in_review' && h.status !== 'draft') throw new HttpErr(422, 'invalid_partner_state', `Cannot reject from ${h.status}.`);
      const before = h.status; h.status = 'rejected'; rejectReasons[h.id] = reason;
      audit(u, 'partner.reject', 'hospital', h.id, { status: before }, { status: 'rejected' }, reason);
    },
    clear_review_flag: (u, id, reason) => {
      if (!reviewFlag(id)) throw new HttpErr(422, 'invalid_state', 'This partner is not under review.');
      db.reviewClearedAt[id] = iso();
      audit(u, 'partner.clear_review_flag', 'hospital', id, { reviewFlag: true }, { reviewFlag: false }, reason);
    },
  };
  const rejectReasons: Record<string, string> = {};
  const setCommission = (u: User, id: string, raw: unknown, reason: string) => {
    if (!can(u.role, 'partners.commission')) throw new HttpErr(403, 'forbidden', 'Only finance can change commission.');
    const bpsV = Number(raw);
    if (!Number.isInteger(bpsV) || bpsV < 0 || bpsV > 3000) throw new HttpErr(400, 'validation_error', 'Commission must be between 0% and 30%.', 'commissionBps');
    const h = partnerDetail(id).hospital;
    const before = h.commissionBps; h.commissionBps = bpsV;
    audit(u, 'partner.commission', 'hospital', h.id, { commissionBps: before }, { commissionBps: bpsV }, reason);
  };
  const withReject = (id: string) => ({ ...partnerDetail(id), rejectReason: rejectReasons[id] ?? null });
  on('PATCH', '/admin/partners/:id', ({ user, params, body }) => {
    if (!user) throw new HttpErr(401, 'unauthorized', 'Sign in again.');
    const act = body?.action as string | undefined;
    if (act && !partnerActs[act]) throw new HttpErr(400, 'validation_error', 'Unknown action.', 'action');
    if (act) need(user, 'partners.review');
    const reason = requireReason(body?.reason);
    partnerDetail(params.id);
    if (body?.commissionBps !== undefined) setCommission(user, params.id, body.commissionBps, reason);
    if (act) partnerActs[act](user, params.id, reason);
    return withReject(params.id);
  });
  on('PATCH', '/admin/partners/:id/commission', ({ user, params, body }) => {
    const u = need(user, 'partners.commission');
    const reason = requireReason(body?.reason);
    setCommission(u, params.id, body?.commissionBps, reason);
    return withReject(params.id);
  });
  // POST /admin/partners/invite {name, email, phone?, city, type}
  on('POST', '/admin/partners/invite', ({ user, body }) => {
    const u = need(user, 'partners.review');
    const name = String(body?.name ?? '').trim(), email = String(body?.email ?? '').trim().toLowerCase(), city = String(body?.city ?? '').trim();
    const type = body?.type;
    if (name.length < 2) throw new HttpErr(400, 'validation_error', 'Enter the partner name.', 'name');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpErr(400, 'validation_error', 'Enter a valid email.', 'email');
    if (!city) throw new HttpErr(400, 'validation_error', 'Enter the city.', 'city');
    if (!/^\+?[1-9]\d{9,14}$/.test(String(body?.phone ?? ''))) throw new HttpErr(400, 'validation_error', 'Enter a mobile number.', 'phone');
    if (!['hospital', 'clinic', 'lab', 'diet_center'].includes(type)) throw new HttpErr(400, 'validation_error', 'Pick a type.', 'type');
    if (db.users.some((x) => x.email === email)) throw new HttpErr(409, 'user_exists', 'That email already has an account.', 'email');
    const hid = nid('hsp');
    db.hospitals.push({ id: hid, name, slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), type, status: 'draft', gstin: '', pan: '', bankAccountRef: null, commissionBps: db.settings.commission_default_bps, city, area: '', about: '', createdAt: iso() });
    const adminUser: User = { id: nid('usr'), name: String(body?.contactName ?? '').trim() || `${name} admin`, email, phone: normPhone(String(body.phone)), role: 'hospital_admin', hospitalId: hid, status: 'active', createdAt: iso() };
    db.users.push(adminUser);
    audit(u, 'partner.invite', 'hospital', hid, null, { name, email, city, type });
    return { hospitalId: hid, userId: adminUser.id, status: 'draft', invited: { email, phone: adminUser.phone } };
  });

  // settlements
  on('GET', '/admin/settlements', ({ user, query }) => { need(user, 'settlements.view'); return settlementPeriod(query.period); });
  on('POST', '/admin/settlements/run', ({ user, body }) => {
    const u = need(user, 'settlements.run');
    const from = String(body?.periodFrom ?? ''), to = String(body?.periodTo ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new HttpErr(400, 'validation_error', 'Pick a period.', 'periodFrom');
    if (mondayOf(from) !== from || addDaysYmd(from, 6) !== to) throw new HttpErr(400, 'validation_error', 'A settlement period runs Monday to Sunday.', 'periodFrom');
    if (to >= istDate(now())) throw new HttpErr(409, 'period_open', 'This week has not ended yet.');
    const fresh = buildSettlements(db, from, to);
    let created = 0, updated = 0, kept = 0;
    for (const f of fresh) {
      const ex = db.settlements.find((s) => s.hospitalId === f.hospitalId && s.periodFrom === from);
      if (!ex) { db.settlements.push(assignInvoice(db, f)); created++; }
      else if (ex.status === 'draft') { Object.assign(ex, { ...f, id: ex.id, invoiceNo: ex.invoiceNo }); updated++; }
      else kept++;
    }
    audit(u, 'settlement.run', 'settlement_period', from, null, { periodFrom: from, periodTo: to, created, updated, kept });
    return settlementPeriod(from);
  });
  on('POST', '/admin/settlements/:id/approve', ({ user, params }) => {
    const u = need(user, 'settlements.approve');
    const s = findSettlement(params.id);
    if (s.status !== 'draft' && s.status !== 'on_hold') throw new HttpErr(409, 'invalid_state', `A ${s.status.replace('_', ' ')} settlement cannot be approved.`);
    const before = s.status; s.status = 'approved'; s.approvedBy = u.name; s.holdReason = null;
    audit(u, 'settlement.approve', 'settlement', s.id, { status: before }, { status: 'approved' });
    return s;
  });
  on('POST', '/admin/settlements/:id/hold', ({ user, params, body }) => {
    const u = need(user, 'settlements.approve');
    const reason = requireReason(body?.reason);
    const s = findSettlement(params.id);
    if (s.status !== 'draft' && s.status !== 'approved') throw new HttpErr(409, 'invalid_state', 'Only draft or approved settlements can be put on hold.');
    const before = s.status; s.status = 'on_hold'; s.holdReason = reason;
    audit(u, 'settlement.hold', 'settlement', s.id, { status: before }, { status: 'on_hold' }, reason);
    return s;
  });
  on('POST', '/admin/settlements/:id/pay', ({ user, params, body }) => {
    const u = need(user, 'settlements.pay');
    const s = findSettlement(params.id);
    const utr = String(body?.utr ?? '').trim().toUpperCase();
    if (!/^[A-Z0-9]{12,22}$/.test(utr)) throw new HttpErr(400, 'validation_error', 'Enter the bank UTR (12 to 22 letters and digits).', 'utr');
    if (s.status !== 'approved') throw new HttpErr(409, 'invalid_state', 'Approve the settlement before marking it paid.');
    s.status = 'paid'; s.utr = utr; s.paidAt = iso(); s.transferId = `trf_${Math.random().toString(36).slice(2, 12)}`;
    audit(u, 'settlement.pay', 'settlement', s.id, { status: 'approved' }, { status: 'paid', utr }, null);
    return s;
  });

  // diet videos
  const validVideo = (b: any, partial = false): Partial<DietVideo> => {
    const out: Partial<DietVideo> = {};
    const str = (k: keyof DietVideo, label: string, max = 120) => {
      if (b?.[k] === undefined) { if (!partial) throw new HttpErr(400, 'validation_error', `${label} is required.`, k); return; }
      const v = String(b[k]).trim();
      if (!v) throw new HttpErr(400, 'validation_error', `${label} is required.`, k);
      if (v.length > max) throw new HttpErr(400, 'validation_error', `${label} is too long.`, k);
      (out as any)[k] = v;
    };
    str('title', 'Title'); str('dishName', 'Dish name'); str('region', 'Region', 60);
    if (b?.youtubeId !== undefined || !partial) {
      if (!/^[A-Za-z0-9_-]{11}$/.test(String(b?.youtubeId ?? ''))) throw new HttpErr(400, 'validation_error', 'YouTube id is 11 letters, digits, - or _.', 'youtubeId');
      out.youtubeId = b.youtubeId;
    }
    if (b?.durationSec !== undefined) out.durationSec = Math.max(0, Math.round(Number(b.durationSec) || 0));
    if (b?.dietTags !== undefined) out.dietTags = (b.dietTags as string[]).map((x) => String(x).trim()).filter(Boolean);
    if (b?.steps !== undefined) out.steps = (b.steps as string[]).map((x) => String(x).trim()).filter(Boolean);
    if (b?.published !== undefined) out.published = !!b.published;
    return out;
  };
  on('GET', '/admin/diet/videos', ({ user, query }) => {
    need(user, 'diet.view');
    let list = [...db.dietVideos].sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
    if (query.q) { const s = query.q.toLowerCase(); list = list.filter((v) => v.title.toLowerCase().includes(s) || v.dishName.toLowerCase().includes(s) || v.dietTags.some((t) => t.includes(s))); }
    if (query.published === 'yes') list = list.filter((v) => v.published);
    if (query.published === 'no') list = list.filter((v) => !v.published);
    return { items: list };
  });
  on('POST', '/admin/diet/videos', ({ user, body }) => {
    const u = need(user, 'diet.manage');
    const base: Omit<DietVideo, 'id' | 'updatedAt' | 'title' | 'dishName' | 'region' | 'youtubeId'> = { dietTags: [], steps: [], durationSec: 0, published: false };
    const v = { id: nid('dvd'), ...base, ...validVideo(body), updatedAt: iso() } as DietVideo;
    db.dietVideos.unshift(v);
    audit(u, 'diet_video.create', 'diet_video', v.id, null, v);
    return v;
  });
  on('PATCH', '/admin/diet/videos/:id', ({ user, params, body }) => {
    const u = need(user, 'diet.manage');
    const v = db.dietVideos.find((x) => x.id === params.id);
    if (!v) throw new HttpErr(404, 'not_found', 'Video not found.');
    const before = { ...v };
    Object.assign(v, validVideo(body, true), { updatedAt: iso() });
    audit(u, body?.published !== undefined && Object.keys(body).length === 1 ? (v.published ? 'diet_video.publish' : 'diet_video.unpublish') : 'diet_video.update', 'diet_video', v.id, before, v);
    return v;
  });
  on('DELETE', '/admin/diet/videos/:id', ({ user, params }) => {
    const u = need(user, 'diet.manage');
    const i = db.dietVideos.findIndex((x) => x.id === params.id);
    if (i < 0) throw new HttpErr(404, 'not_found', 'Video not found.');
    const [v] = db.dietVideos.splice(i, 1);
    audit(u, 'diet_video.delete', 'diet_video', v.id, v, null);
    return { ok: true };
  });

  // users
  const UH: UhRole[] = ['uh_ops', 'uh_support', 'uh_finance', 'uh_super'];
  on('GET', '/admin/users', ({ user }) => { need(user, 'users.manage'); return { items: db.users.filter((u) => isUhRole(u.role)) }; });
  on('POST', '/admin/users', ({ user, body }) => {
    const u = need(user, 'users.manage');
    const name = String(body?.name ?? '').trim();
    const email = String(body?.email ?? '').trim().toLowerCase();
    const phone = body?.phone ? normPhone(String(body.phone)) : null;
    if (name.length < 2) throw new HttpErr(400, 'validation_error', 'Enter a name.', 'name');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpErr(400, 'validation_error', 'Enter a valid email.', 'email');
    if (phone && !/^\+91[6-9]\d{9}$/.test(phone)) throw new HttpErr(400, 'validation_error', 'Enter a valid mobile number.', 'phone');
    if (!UH.includes(body?.role)) throw new HttpErr(400, 'validation_error', 'Pick a role.', 'role');
    if (db.users.some((x) => x.email === email || (phone && x.phone === phone))) throw new HttpErr(409, 'conflict', 'Someone already uses this email or phone.', 'email');
    const nu: User = { id: nid('usr'), name, email, phone, role: body.role, hospitalId: null, status: 'active', createdAt: iso(), lastActiveAt: null };
    db.users.push(nu);
    audit(u, 'user.invite', 'user', nu.id, null, { name, email, role: nu.role });
    return nu;
  });
  on('PATCH', '/admin/users/:id', ({ user, params, body }) => {
    const u = need(user, 'users.manage');
    const reason = requireReason(body?.reason);
    const t = db.users.find((x) => x.id === params.id && isUhRole(x.role));
    if (!t) throw new HttpErr(404, 'not_found', 'User not found.');
    if (t.id === u.id) throw new HttpErr(409, 'self_change', 'You cannot change your own role or access.');
    const before = { role: t.role, status: t.status };
    if (body.role !== undefined) { if (!UH.includes(body.role)) throw new HttpErr(400, 'validation_error', 'Pick a role.', 'role'); t.role = body.role; }
    if (body.status !== undefined) {
      if (body.status !== 'active' && body.status !== 'disabled') throw new HttpErr(400, 'validation_error', 'Unknown status.', 'status');
      t.status = body.status;
      if (t.status === 'disabled') for (const s of db.sessions.values()) if (s.userId === t.id) s.revoked = true;
    }
    if (before.role === 'uh_super' && (t.role !== 'uh_super' || t.status === 'disabled') && !db.users.some((x) => x.role === 'uh_super' && x.status === 'active')) {
      Object.assign(t, before);
      throw new HttpErr(409, 'last_super', 'Keep at least one active super admin.');
    }
    audit(u, 'user.update', 'user', t.id, before, { role: t.role, status: t.status }, reason);
    return t;
  });

  // settings
  on('GET', '/admin/settings', ({ user }) => { need(user, 'settings.view'); return db.settings; });
  on('PUT', '/admin/settings', ({ user, body }) => {
    const u = need(user, 'settings.manage');
    const reason = requireReason(body?.reason);
    const v = body?.values as PlatformSettings;
    const intIn = (k: keyof PlatformSettings, lo: number, hi: number, label: string) => {
      const n = Number(v?.[k]);
      if (!Number.isInteger(n) || n < lo || n > hi) throw new HttpErr(400, 'validation_error', `${label} is out of range.`, k);
      return n;
    };
    const next: PlatformSettings = {
      platform_fee_paise: intIn('platform_fee_paise', 0, 20000, 'Platform fee'),
      commission_default_bps: intIn('commission_default_bps', 0, 3000, 'Default commission'),
      tds_bps: intIn('tds_bps', 0, 500, 'TDS'),
      full_refund_hours: intIn('full_refund_hours', 1, 72, 'Full refund window'),
      half_refund_hours: intIn('half_refund_hours', 0, 72, 'Half refund window'),
      free_reschedule_hours: intIn('free_reschedule_hours', 0, 72, 'Free reschedule window'),
      support_refund_cap_paise: intIn('support_refund_cap_paise', 0, 10_000_00, 'Support refund cap'),
      bot_refund_cap_paise: intIn('bot_refund_cap_paise', 0, 50000, 'Bot refund cap'),
    };
    if (next.half_refund_hours >= next.full_refund_hours) throw new HttpErr(400, 'validation_error', 'The 50% window must be shorter than the full refund window.', 'half_refund_hours');
    if (next.bot_refund_cap_paise > next.support_refund_cap_paise) throw new HttpErr(400, 'validation_error', 'The bot cap cannot be above the support cap.', 'bot_refund_cap_paise');
    const before = { ...db.settings };
    const changed = Object.fromEntries(Object.entries(next).filter(([k, val]) => before[k as keyof PlatformSettings] !== val));
    db.settings = next;
    audit(u, 'settings.update', 'setting', Object.keys(changed).join(',') || 'none', Object.fromEntries(Object.keys(changed).map((k) => [k, before[k as keyof PlatformSettings]])), changed, reason);
    return next;
  });

  // audit
  on('GET', '/admin/audit', ({ user, query }) => {
    need(user, 'audit.view');
    let list = db.audit;
    if (query.entity) list = list.filter((a) => a.entity === query.entity);
    if (query.actor) list = list.filter((a) => a.actorUserId === query.actor);
    if (query.action) list = list.filter((a) => a.action.startsWith(query.action));
    return page(list, query);
  });

  // ---------- transport
  const authUser = (headers: Record<string, string>): User | null => {
    const h = headers.Authorization ?? '';
    const m = /^Bearer m\.(.+)$/.exec(h);
    if (!m) return null;
    const s = db.sessions.get(m[1]);
    if (!s || s.revoked) return null;
    const u = db.users.find((x) => x.id === s.userId);
    return u && u.status === 'active' ? u : null;
  };

  const handle = async (req: TransportReq) => {
    for (const [m, re, h] of routes) {
      if (m !== req.method) continue;
      const match = re.exec(req.path);
      if (!match) continue;
      try {
        const user = authUser(req.headers);
        if (req.path.startsWith('/admin/') || req.path === '/me') {
          if (!user) throw new HttpErr(401, 'unauthorized', 'Sign in again.');
          if (req.path.startsWith('/admin/') && !isUhRole(user.role)) throw new HttpErr(403, 'forbidden', 'Urban Health staff only.');
        }
        const query = Object.fromEntries(Object.entries(req.query ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)]));
        const out = h({ params: { ...(match.groups ?? {}) }, query, body: req.body ? JSON.parse(JSON.stringify(req.body)) : req.body, user, db });
        return { status: 200, body: JSON.parse(JSON.stringify(out)) };
      } catch (e) {
        if (e instanceof HttpErr) return { status: e.status, body: { error: { code: e.code, message: e.message, field: e.field } } };
        console.error(e);
        return { status: 500, body: { error: { code: 'internal', message: 'Mock server error.' } } };
      }
    }
    return { status: 404, body: { error: { code: 'not_found', message: `No route ${req.method} ${req.path}` } } };
  };

  const latency = import.meta.env.MODE === 'test' ? 0 : 180;
  const transport: Transport = (req) => new Promise((resolve) => setTimeout(() => resolve(handle(req)), latency + Math.random() * latency));
  return { db, transport, handle };
}

function normPhone(raw: string) {
  const d = raw.replace(/\D/g, '');
  if (d.length === 10) return `+91${d}`;
  if (d.length === 12 && d.startsWith('91')) return `+${d}`;
  return raw.startsWith('+') ? `+${d}` : d;
}
function maskEmail(e: string) {
  const [u, dom] = e.split('@');
  if (!dom) return e;
  return `${u.slice(0, 2)}${'•'.repeat(Math.max(1, u.length - 2))}@${dom}`;
}
