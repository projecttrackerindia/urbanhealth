// In-memory fake backend that obeys CONTRACT §3, §5, §6, §7 and the shared state machine.
// Enabled with VITE_API_MOCK=1. Every handler is scoped to the caller's hospital.
import { canTransition, CODE_PREFIX, DEFAULTS, refundFor, TERMINAL, type BookingStatus, type Role } from '@uh/shared';
import type * as T from '@/api/types';
import type { Transport } from '@/api/http';
import { dayRange, istToUtc, istWeekday, shiftYmd, todayYmd, ymd } from '@/lib/format';
import { settlementTotals } from '@/lib/settlement';
import { toCsv } from '@/lib/csv';
import { HOSPITAL_STAFF_ROLES } from '@/lib/roles';
import { nextId, seed, type DB } from './db';

export const MOCK_OTP = '123456';
const REFRESH_KEY = 'uh_mock_refresh';

const DB_KEY = 'uh_mock_db_v1';
const PERSIST = import.meta.env.MODE !== 'test' && typeof sessionStorage !== 'undefined';
function load(): DB {
  if (PERSIST) {
    try {
      const raw = sessionStorage.getItem(DB_KEY);
      if (raw) { const saved = JSON.parse(raw) as { day: string; db: DB }; if (saved.day === todayYmd()) return saved.db; }
    } catch { /* corrupt or full: reseed */ }
  }
  return boot();
}
/** Keep the fake backend's state across page reloads in this tab (like a real server would). */
function persist() { if (PERSIST) try { sessionStorage.setItem(DB_KEY, JSON.stringify({ day: todayYmd(), db })); } catch { /* quota */ } }
let db: DB = load();
let refreshCookie: string | null = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(REFRESH_KEY) : null;
const idem = new Map<string, { status: number; body: unknown }>();

function boot(now = new Date()): DB {
  const d = seed(now);
  buildSettlements(d, now);
  return d;
}
/** Reset to fresh seed data (tests). */
export function resetMock(now = new Date()) { db = boot(now); refreshCookie = null; idem.clear(); try { sessionStorage.removeItem(REFRESH_KEY); sessionStorage.removeItem(DB_KEY); } catch { /* no storage */ } }
export const mockDb = () => db;

class HttpErr extends Error { constructor(public status: number, public code: string, msg: string, public field?: string, public details?: unknown) { super(msg); } }
const err = (status: number, code: string, msg: string, field?: string, details?: unknown) => new HttpErr(status, code, msg, field, details);

type Ctx = { method: string; path: string; params: Record<string, string>; query: Record<string, string>; body: any; user: T.User | null };
type Handler = (c: Ctx) => unknown;
const routes: { method: string; re: RegExp; keys: string[]; h: Handler; auth: boolean }[] = [];
function route(spec: string, h: Handler, auth = true) {
  const [method, pattern] = spec.split(' ') as [string, string];
  const keys: string[] = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_m, k) => { keys.push(k); return '([^/]+)'; }).replace(/\./g, '\\.') + '$');
  routes.push({ method, re, keys, h, auth });
}

// ---------------------------------------------------------------- helpers
const now = () => new Date();
const iso = () => now().toISOString();
const user = (c: Ctx) => c.user!;
const need = (c: Ctx, roles: Role[]) => { if (!roles.includes(user(c).role)) throw err(403, 'forbidden', 'Your role cannot do this.'); };
const hid = (c: Ctx) => { const h = user(c).hospitalId; if (!h) throw err(403, 'forbidden', 'No hospital on this account.'); return h; };
const audit = (_c: Ctx, _action: string, _entity: string, _id: string) => { /* AuditLog lives in the API; admin console reads it */ };
function page<X>(items: X[], q: Record<string, string>): T.Page<X> {
  const limit = Math.min(Number(q.limit) || 25, 200);
  const off = Number(q.cursor) || 0;
  const slice = items.slice(off, off + limit);
  return { items: slice, nextCursor: off + limit < items.length ? String(off + limit) : null, total: items.length };
}
const like = (s: string | null | undefined, q: string) => !!s && s.toLowerCase().includes(q.toLowerCase());
function scopedBooking(c: Ctx, id: string) {
  const b = db.bookings.find((x) => x.id === id);
  if (!b || b.hospitalId !== user(c).hospitalId) throw err(404, 'not_found', 'Booking not found.');
  return b;
}
function scopedProvider(c: Ctx, id: string) {
  const p = db.providers.find((x) => x.id === id);
  if (!p || p.hospitalId !== hid(c)) throw err(404, 'not_found', 'Doctor not found.');
  return p;
}
const onDay = (b: T.Booking, day: string) => { const r = dayRange(day); const t = new Date(b.startsAt); return t >= r.from && t <= r.to; };
const ACTIVE: BookingStatus[] = ['pending_payment', 'confirmed', 'collector_assigned'];
/** Payouts go out on Tuesday: the first Tuesday on or after both the settlement week + 2 days and today. */
const payoutDate = (periodTo: string) => {
  let d = shiftYmd(ymd(periodTo), 2);
  const t = todayYmd(); if (d < t) d = t;
  while (istWeekday(istToUtc(d, '12:00')) !== 2) d = shiftYmd(d, 1);
  return istToUtc(d, '11:00');
};
const minsOf = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h! * 60 + m!; };
const istMins = (isoStr: string) => { const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(isoStr)).split(':').map(Number); return h! * 60 + m!; };

/** The single gate for every state change (§5). Writes a BookingEvent and runs side effects. */
export function transition(b: T.Booking, to: BookingStatus, actor: { id: string | null; role: Role; name?: string }, reason?: string) {
  const chk = canTransition(b.type, b.mode, b.status, to, actor.role);
  if (!chk.ok) throw err(chk.code === 'forbidden' ? 403 : 409, chk.code, chk.code === 'forbidden' ? `A ${actor.role.replace('_', ' ')} cannot move this booking to ${to}.` : `Cannot move from ${b.status} to ${to}.`);
  db.events.push({ id: nextId(db, 'ev'), bookingId: b.id, from: b.status, to, actorUserId: actor.id, actorName: actor.name, actorRole: actor.role, reason: reason ?? null, at: iso() });
  b.status = to;
  if (to === 'checked_in') b.checkedInAt = iso();
  if (to === 'cancelled_by_clinic') {
    b.cancelReason = reason ?? 'Cancelled by clinic'; b.cancelledBy = 'clinic';
    const pay = db.payments.find((p) => p.bookingId === b.id && p.status === 'captured');
    if (pay) {
      const r = refundFor(b, new Date(b.startsAt), now(), 'clinic');
      db.refunds.push({ id: nextId(db, 'rf'), paymentId: pay.id, bookingId: b.id, bookingCode: b.code, amountPaise: r.refundPaise, reason: r.rule, initiatedBy: actor.id ?? 'system', status: 'pending', gatewayRefundId: null, utr: null, createdAt: iso() });
      pay.status = 'refunded';
    }
    const weekAgo = now().getTime() - 7 * 86400000;
    const recent = db.events.filter((e) => e.to === 'cancelled_by_clinic' && new Date(e.at).getTime() > weekAgo && db.bookings.find((x) => x.id === e.bookingId)?.hospitalId === b.hospitalId).length;
    if (recent >= 3) db.hospitals.find((h) => h.id === b.hospitalId)!.review = true;
  }
  return b;
}
const actorOf = (c: Ctx) => ({ id: user(c).id, role: user(c).role, name: user(c).name });

// ---------------------------------------------------------------- slots & conflicts
function slotsFor(providerId: string, day: string, mode: 'clinic' | 'video'): T.Slot[] {
  const wd = istWeekday(istToUtc(day, '12:00'));
  const blocks = db.schedules.filter((s) => s.providerId === providerId && s.weekday === wd && s.mode === mode);
  const leaves = db.leaves.filter((l) => l.providerId === providerId);
  const out: T.Slot[] = [];
  for (const bl of blocks) {
    for (let m = minsOf(bl.start); m + bl.slotMinutes <= minsOf(bl.end); m += bl.slotMinutes) {
      const hh = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      const s = istToUtc(day, hh); const e = new Date(new Date(s).getTime() + bl.slotMinutes * 60000).toISOString();
      if (new Date(s) < now()) continue;
      if (leaves.some((l) => new Date(s) < new Date(l.to) && new Date(e) > new Date(l.from))) continue;
      const taken = db.bookings.filter((b) => b.providerId === providerId && b.startsAt === s && !TERMINAL.includes(b.status)).length;
      if (taken < bl.perSlot) out.push({ startsAt: s, endsAt: e, left: bl.perSlot - taken });
    }
  }
  return out.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}
const fitsBlocks = (b: T.Booking, blocks: T.ScheduleBlock[]) => {
  const wd = istWeekday(b.startsAt); const m = istMins(b.startsAt);
  return blocks.some((bl) => bl.weekday === wd && bl.mode === (b.mode === 'video' ? 'video' : 'clinic') && m >= minsOf(bl.start) && m < minsOf(bl.end));
};
const upcomingFor = (providerId: string) => db.bookings.filter((b) => b.providerId === providerId && ACTIVE.includes(b.status) && new Date(b.startsAt) > now());
function cancelAffected(list: T.Booking[], c: Ctx, reason: string) {
  for (const b of list) transition(b, 'cancelled_by_clinic', actorOf(c), reason); // WhatsApp + refund are outbox side effects in the real API
  return list.length;
}
function addLeave(c: Ctx, providerId: string, body: { from: string; to: string; reason: string }, apply: boolean) {
  if (!body.from || !body.to || new Date(body.to) <= new Date(body.from)) throw err(400, 'validation', 'End must be after start.', 'to');
  const hit = upcomingFor(providerId).filter((b) => new Date(b.startsAt) < new Date(body.to) && new Date(b.endsAt) > new Date(body.from));
  if (hit.length && !apply) throw err(409, 'affected_bookings', `${hit.length} booking(s) fall inside this leave.`, undefined, { bookings: hit });
  const leave: T.Leave = { id: nextId(db, 'lv'), providerId, from: body.from, to: body.to, reason: body.reason || 'Leave' };
  db.leaves.push(leave);
  const cancelled = cancelAffected(hit, c, `Doctor on leave: ${leave.reason}`);
  return { leave, cancelled };
}

// ---------------------------------------------------------------- settlements (for hospital payouts)
function buildSettlements(d: DB, at: Date) {
  const today = ymd(at);
  const wd = istWeekday(istToUtc(today, '12:00'));
  const thisMonday = shiftYmd(today, -((wd + 6) % 7));
  for (const weeksBack of [3, 2, 1]) {
    const from = shiftYmd(thisMonday, -7 * weeksBack);
    for (const h of d.hospitals.filter((x) => x.status === 'live')) {
      const r0 = dayRange(from).from; const r1 = dayRange(shiftYmd(from, 6)).to;
      const done = d.bookings.filter((b) => b.hospitalId === h.id && ['completed', 'report_ready'].includes(b.status) && new Date(b.startsAt) >= r0 && new Date(b.startsAt) <= r1);
      const lines: T.SettlementLine[] = done.map((b) => ({ bookingId: b.id, code: b.code, date: b.startsAt, feePaise: b.feePaise - b.discountPaise, commissionBps: h.commissionBps, taxable: false, refundPaise: 0 }));
      const t = settlementTotals(lines);
      const s: T.Settlement = { id: nextId(d, 'st'), hospitalId: h.id, hospitalName: h.name, periodFrom: r0.toISOString(), periodTo: r1.toISOString(), ...t,
        status: weeksBack === 1 ? 'approved' : 'paid', utr: weeksBack === 1 ? null : `HDFCN${52000000 + d.n}`, paidAt: weeksBack === 1 ? null : istToUtc(shiftYmd(from, 8), '11:00'), transferId: null };
      d.settlements.push(s); d.settlementLines[s.id] = lines;
    }
  }
}

// ---------------------------------------------------------------- auth (§3)
const findStaff = (target: string) => {
  const t = target.trim().toLowerCase();
  const digits = t.replace(/\D/g, '');
  return db.users.find((u) => u.role !== 'customer' && ((u.email && u.email.toLowerCase() === t) || (u.phone && digits.length >= 10 && u.phone.replace(/\D/g, '').endsWith(digits.slice(-10)))));
};
route('POST /auth/otp/send', (c) => {
  const { target, channel } = c.body ?? {};
  if (!target || typeof target !== 'string') throw err(400, 'validation', 'Enter your phone number or email.', 'target');
  if (channel !== 'whatsapp' && channel !== 'email') throw err(400, 'validation', 'Pick WhatsApp or email.', 'channel');
  const u = findStaff(target);
  if (!u) throw err(404, 'not_found', 'No staff account uses this phone or email. Ask your admin to invite you.', 'target');
  if (u.status === 'disabled') throw err(403, 'account_disabled', 'This account has been disabled. Ask your admin.');
  if (channel === 'email' && !u.email) throw err(400, 'validation', 'No email on this account. Use WhatsApp.', 'channel');
  if (channel === 'whatsapp' && u.phone?.endsWith('0005')) throw err(502, 'channel_failed', 'WhatsApp could not deliver the code. Try email instead.');
  const t = Date.now();
  const recent = db.otps.filter((o) => o.userId === u.id && t - o.createdAt < 3600_000);
  const last = recent[recent.length - 1];
  if (last && t - last.createdAt < 30_000) throw err(429, 'resend_too_soon', 'Please wait before asking for a new code.', undefined, { retryAfterSec: Math.ceil((30_000 - (t - last.createdAt)) / 1000) });
  if (recent.length >= 5) throw err(429, 'rate_limited', 'Too many codes this hour. Try again later.');
  const o = { id: nextId(db, 'otp'), target, channel, userId: u.id, attempts: 0, createdAt: t, expiresAt: t + 5 * 60_000 } as DB['otps'][number];
  db.otps.push(o);
  return { challengeId: o.id, channel, resendAfterSec: 30, expiresInSec: 300, devCode: MOCK_OTP } satisfies T.OtpSendResult;
}, false);
route('POST /auth/otp/verify', (c) => {
  const o = db.otps.find((x) => x.id === c.body?.challengeId);
  if (!o || o.consumedAt) throw err(400, 'invalid_challenge', 'This code has expired. Ask for a new one.');
  if (Date.now() > o.expiresAt) throw err(410, 'expired', 'This code has expired. Ask for a new one.');
  if (o.attempts >= 5) throw err(423, 'locked', 'Too many wrong codes. Ask for a new code.');
  if (String(c.body?.code) !== MOCK_OTP) {
    o.attempts++;
    if (o.attempts >= 5) throw err(423, 'locked', 'Too many wrong codes. Ask for a new code.');
    throw err(400, 'invalid_code', `Wrong code. ${5 - o.attempts} tries left.`, 'code', { attemptsLeft: 5 - o.attempts });
  }
  o.consumedAt = Date.now();
  const s = { id: nextId(db, 'ses'), userId: o.userId };
  db.sessions.push(s);
  refreshCookie = s.id; try { sessionStorage.setItem(REFRESH_KEY, s.id); } catch { /* */ }
  return { access: `mock.${s.id}`, user: db.users.find((u) => u.id === o.userId)!, isNew: false } satisfies T.OtpVerifyResult;
}, false);
route('POST /auth/refresh', () => {
  const s = db.sessions.find((x) => x.id === refreshCookie && !x.revoked);
  if (!s) throw err(401, 'unauthenticated', 'Session expired.');
  const u = db.users.find((x) => x.id === s.userId);
  if (!u || u.status !== 'active') throw err(401, 'unauthenticated', 'Session expired.');
  // rotate
  s.revoked = true;
  const n = { id: nextId(db, 'ses'), userId: s.userId };
  db.sessions.push(n); refreshCookie = n.id; try { sessionStorage.setItem(REFRESH_KEY, n.id); } catch { /* */ }
  return { access: `mock.${n.id}` };
}, false);
route('POST /auth/logout', (c) => {
  const s = db.sessions.find((x) => x.id === refreshCookie); if (s) s.revoked = true;
  refreshCookie = null; try { sessionStorage.removeItem(REFRESH_KEY); } catch { /* */ }
  void c; return null;
}, false);
route('GET /me', (c) => user(c));
route('PATCH /me', (c) => Object.assign(user(c), { name: c.body.name ?? user(c).name, email: c.body.email ?? user(c).email }));

// ---------------------------------------------------------------- catalog
route('GET /specialties', () => db.specialties);
const DIET_VIDEOS: T.DietVideo[] = [
  ['Ragi dosa', 'Karnataka', ['diabetes', 'veg']], ['Kerala fish curry, less oil', 'Kerala', ['heart', 'nonveg']], ['Moong dal chilla', 'North', ['weight', 'veg']],
  ['Avial', 'Kerala', ['veg']], ['Sprouts poha', 'Maharashtra', ['weight', 'veg']], ['Sambar with red rice', 'Kerala', ['diabetes', 'veg']], ['Oats upma', 'South', ['weight', 'veg']],
  ['Light chicken stew', 'Kerala', ['nonveg']], ['Methi thepla', 'Gujarat', ['diabetes', 'veg']], ['Sunday meal prep: 5 lunches', 'South', ['weight']],
].map(([d, r, t], i) => ({ id: `dv_${i + 1}`, title: `${d} in 10 minutes`, dishName: d as string, region: r as string, dietTags: t as string[], youtubeId: `uhdiet${i + 1}`, durationSec: 300 + i * 40 }));
route('GET /diet/videos', (c) => page(DIET_VIDEOS.filter((v) => !c.query.q || like(v.title, c.query.q) || v.dietTags.includes(c.query.q)), c.query));
route('GET /providers/:id/slots', (c) => slotsFor(c.params.id!, c.query.date || todayYmd(), (c.query.mode as 'clinic' | 'video') || 'clinic'));

// ---------------------------------------------------------------- hospital (§7, scoped)
const HADMIN: Role[] = ['hospital_admin'];
function onboardingState(h: string): T.OnboardingState {
  const ob = db.onboarding[h] ?? (db.onboarding[h] = { completed: [], draft: {} });
  return { hospital: db.hospitals.find((x) => x.id === h)!, completed: [...ob.completed].sort(), documents: db.documents.filter((d) => d.hospitalId === h), draft: ob.draft };
}
route('GET /hospital/onboarding', (c) => { need(c, HADMIN); return onboardingState(hid(c)); });
route('PUT /hospital/onboarding/:step', (c) => {
  need(c, HADMIN);
  const h = hid(c); const step = Number(c.params.step);
  if (!(step >= 1 && step <= 6)) throw err(404, 'not_found', 'Unknown step.');
  const hosp = db.hospitals.find((x) => x.id === h)!;
  const ob = db.onboarding[h] ?? (db.onboarding[h] = { completed: [], draft: {} });
  const key = (['details', 'details', 'doctors', 'lab', 'bank', 'agreement'] as const)[step - 1];
  const data = c.body?.data ?? {};
  if (step !== 2) ob.draft[key] = { ...(ob.draft[key] ?? {}), ...data };
  if (c.body?.submit) {
    if (step === 1 && !data.name) throw err(400, 'validation', 'Hospital name is required.', 'name');
    if (step === 2) {
      const docs = db.documents.filter((d) => d.hospitalId === h && d.status !== 'rejected');
      for (const k of ['clinical_establishment', 'pan'] as const) if (!docs.some((d) => d.kind === k)) throw err(400, 'validation', 'Upload all required documents first.', k);
    }
    if (step === 5) {
      if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(String(data.gstin ?? ''))) throw err(400, 'validation', 'Enter a valid 15-character GSTIN.', 'gstin');
      hosp.gstin = String(data.gstin); hosp.pan = String(data.pan ?? hosp.pan ?? '') || null;
      hosp.bankAccountRef = hosp.bankAccountRef ?? `acc_${h.slice(2, 8)}${db.n}`; // the API creates the Razorpay linked account; raw numbers never stored
      delete (ob.draft.bank as Record<string, unknown>).accountNumber;
    }
    if (step === 1) Object.assign(hosp, { name: data.name, type: data.type ?? hosp.type, city: data.city ?? hosp.city, area: data.area ?? hosp.area, about: data.about ?? hosp.about });
    if (step === 6) {
      if (!data.accepted) throw err(400, 'validation', 'Accept the partner agreement to finish.', 'accepted');
      if (hosp.status === 'draft' || hosp.status === 'rejected') hosp.status = 'in_review';
    }
    if (!ob.completed.includes(step)) ob.completed.push(step);
  }
  audit(c, 'onboarding.save', 'Hospital', h);
  return onboardingState(h);
});
route('POST /hospital/documents/presign', (c) => { need(c, HADMIN); const key = `partners/${hid(c)}/${c.body.kind}-${Date.now()}-${c.body.fileName}`; return { uploadUrl: `mock://upload/${key}`, fileKey: key }; });
route('POST /hospital/documents', (c) => {
  need(c, HADMIN);
  const h = hid(c);
  db.documents = db.documents.filter((d) => !(d.hospitalId === h && d.kind === c.body.kind));
  const d: T.PartnerDocument = { id: nextId(db, 'doc'), hospitalId: h, kind: c.body.kind, fileKey: c.body.fileKey, fileName: c.body.fileName, status: 'uploaded', expiresAt: c.body.expiresAt ?? null, note: null, uploadedAt: iso() };
  db.documents.push(d); return d;
});
route('GET /hospital/dashboard', (c): T.HospitalDashboard => {
  need(c, HADMIN);
  const h = hid(c); const day = todayYmd();
  const todays = db.bookings.filter((b) => b.hospitalId === h && onDay(b, day));
  const wk = now().getTime() - 7 * 86400000;
  const revenue = db.bookings.filter((b) => b.hospitalId === h && b.paid && new Date(b.startsAt).getTime() > wk && !['cancelled_by_clinic', 'cancelled_by_patient'].includes(b.status)).reduce((a, b) => a + b.feePaise - b.discountPaise, 0);
  const next = db.settlements.filter((s) => s.hospitalId === h && s.status === 'approved').sort((a, b) => b.periodFrom.localeCompare(a.periodFrom))[0];
  const wd = istWeekday(istToUtc(day, '12:00'));
  return {
    hospital: db.hospitals.find((x) => x.id === h)!,
    bookingsToday: todays.filter((b) => !['cancelled_by_patient', 'cancelled_by_clinic', 'payment_failed'].includes(b.status)).length,
    checkedIn: todays.filter((b) => b.checkedInAt).length, noShows: todays.filter((b) => b.status === 'no_show').length, revenueWeekPaise: revenue,
    doctorsToday: db.providers.filter((p) => p.hospitalId === h && p.status !== 'inactive').map((p) => {
      const blocks = db.schedules.filter((s) => s.providerId === p.id && s.weekday === wd);
      const slots = blocks.reduce((a, s) => a + Math.floor((minsOf(s.end) - minsOf(s.start)) / s.slotMinutes) * s.perSlot, 0);
      const onLeave = p.status === 'on_leave' || db.leaves.some((l) => l.providerId === p.id && new Date(l.from) <= now() && new Date(l.to) >= now());
      return { providerId: p.id, name: p.name, specialty: db.specialties.find((s) => s.id === p.specialtyIds[0])?.name ?? '—', slots: onLeave ? 0 : slots,
        booked: todays.filter((b) => b.providerId === p.id && !['cancelled_by_patient', 'cancelled_by_clinic'].includes(b.status)).length,
        status: onLeave ? 'on_leave' : !blocks.length ? 'off' : blocks.every((b) => b.mode === 'video') ? 'video_only' : 'on_duty' };
    }),
    lab: { homeVisits: todays.filter((b) => b.type === 'lab' && b.mode === 'home').length, collected: todays.filter((b) => b.type === 'lab' && ['sample_collected', 'processing', 'report_ready'].includes(b.status)).length,
      reportsDue: todays.filter((b) => b.type === 'lab' && ['sample_collected', 'processing'].includes(b.status)).length },
    nextPayout: next ? { amountPaise: next.netPaise, date: payoutDate(next.periodTo) } : null,
  };
});
route('GET /hospital/providers', (c) => {
  need(c, HADMIN.concat(['front_desk', 'lab_staff']));
  let list = db.providers.filter((p) => p.hospitalId === hid(c));
  if (c.query.q) list = list.filter((p) => like(p.name, c.query.q!) || like(p.qualification, c.query.q!));
  if (c.query.kind) list = list.filter((p) => p.kind === c.query.kind);
  if (c.query.status) list = list.filter((p) => p.status === c.query.status);
  return page(list, c.query);
});
route('GET /hospital/providers/:id', (c) => { need(c, HADMIN); return scopedProvider(c, c.params.id!); });
const validateProvider = (b: Partial<T.ProviderInput>, partial: boolean) => {
  if (!partial || b.name !== undefined) if (!b.name || b.name.trim().length < 3) throw err(400, 'validation', 'Name is required.', 'name');
  if (b.clinicFeePaise !== undefined && (b.clinicFeePaise < 0 || !Number.isInteger(b.clinicFeePaise))) throw err(400, 'validation', 'Fee must be a whole number of paise.', 'clinicFeePaise');
  if (b.videoFeePaise !== undefined && b.videoFeePaise < 0) throw err(400, 'validation', 'Fee cannot be negative.', 'videoFeePaise');
};
route('POST /hospital/providers', (c) => {
  need(c, HADMIN); validateProvider(c.body, false);
  const p: T.Provider = { ...c.body, id: nextId(db, 'pr'), hospitalId: hid(c), ratingAvg: 0, ratingCount: 0, userId: null, photoUrl: null };
  db.providers.push(p); audit(c, 'provider.create', 'Provider', p.id); return p;
});
route('PATCH /hospital/providers/:id', (c) => { need(c, HADMIN); validateProvider(c.body, true); const p = scopedProvider(c, c.params.id!); Object.assign(p, c.body); return p; });
route('DELETE /hospital/providers/:id', (c) => {
  need(c, HADMIN); const p = scopedProvider(c, c.params.id!);
  if (upcomingFor(p.id).length) throw err(409, 'has_bookings', 'This doctor has upcoming bookings. Mark them inactive or add leave first.');
  p.status = 'inactive'; return null;
});
route('GET /hospital/providers/:id/schedule', (c) => { need(c, HADMIN); scopedProvider(c, c.params.id!); return { blocks: db.schedules.filter((s) => s.providerId === c.params.id) }; });
route('PUT /hospital/providers/:id/schedule', (c) => {
  need(c, HADMIN); const p = scopedProvider(c, c.params.id!);
  const blocks: T.ScheduleBlock[] = c.body?.blocks ?? [];
  for (const b of blocks) {
    if (!(b.weekday >= 0 && b.weekday <= 6)) throw err(400, 'validation', 'Bad weekday.', 'weekday');
    if (minsOf(b.end) <= minsOf(b.start)) throw err(400, 'validation', `End must be after start (${b.start}–${b.end}).`, 'end');
    if (![10, 15, 20, 30, 45, 60].includes(b.slotMinutes)) throw err(400, 'validation', 'Slot length must be 10–60 minutes.', 'slotMinutes');
    if (!(b.perSlot >= 1 && b.perSlot <= 10)) throw err(400, 'validation', 'Patients per slot must be 1–10.', 'perSlot');
  }
  for (const a of blocks) for (const b of blocks) if (a !== b && a.weekday === b.weekday && minsOf(a.start) < minsOf(b.end) && minsOf(b.start) < minsOf(a.end))
    throw err(400, 'validation', 'Two blocks overlap on the same day.', 'blocks');
  const affected = upcomingFor(p.id).filter((b) => !fitsBlocks(b, blocks));
  if (affected.length && c.query.apply !== '1') throw err(409, 'affected_bookings', `${affected.length} booked patient(s) fall outside the new schedule.`, undefined, { bookings: affected });
  db.schedules = db.schedules.filter((s) => s.providerId !== p.id).concat(blocks.map((b) => ({ ...b, id: nextId(db, 'sch'), providerId: p.id })));
  const cancelled = cancelAffected(affected, c, 'Schedule changed by the hospital');
  return { blocks: db.schedules.filter((s) => s.providerId === p.id), cancelled };
});
route('GET /hospital/providers/:id/leave', (c) => { need(c, HADMIN); scopedProvider(c, c.params.id!); return db.leaves.filter((l) => l.providerId === c.params.id).sort((a, b) => b.from.localeCompare(a.from)); });
route('POST /hospital/providers/:id/leave', (c) => { need(c, HADMIN); scopedProvider(c, c.params.id!); return addLeave(c, c.params.id!, c.body, c.query.apply === '1'); });
route('DELETE /hospital/providers/:id/leave/:lid', (c) => { need(c, HADMIN); scopedProvider(c, c.params.id!); db.leaves = db.leaves.filter((l) => l.id !== c.params.lid); return null; });
route('GET /hospital/lab-tests', (c) => {
  need(c, HADMIN.concat(['lab_staff']));
  let list = db.labTests.filter((t) => t.hospitalId === hid(c));
  if (c.query.q) list = list.filter((t) => like(t.name, c.query.q!) || like(t.code, c.query.q!) || t.includes.some((i) => like(i, c.query.q!)));
  return page(list, c.query);
});
const validateTest = (b: Partial<T.LabTestInput>, partial: boolean) => {
  if (!partial || b.name !== undefined) if (!b.name?.trim()) throw err(400, 'validation', 'Test name is required.', 'name');
  if (!partial || b.priceP !== undefined) if (!(Number.isInteger(b.priceP) && b.priceP! > 0)) throw err(400, 'validation', 'Price must be more than ₹0.', 'priceP');
};
route('POST /hospital/lab-tests', (c) => { need(c, HADMIN); validateTest(c.body, false); const t = { ...c.body, id: nextId(db, 'lt'), hospitalId: hid(c) }; db.labTests.push(t); return t; });
route('PATCH /hospital/lab-tests/:id', (c) => {
  need(c, HADMIN); validateTest(c.body, true);
  const t = db.labTests.find((x) => x.id === c.params.id && x.hospitalId === hid(c)); if (!t) throw err(404, 'not_found', 'Test not found.');
  return Object.assign(t, c.body);
});
route('DELETE /hospital/lab-tests/:id', (c) => {
  need(c, HADMIN);
  const t = db.labTests.find((x) => x.id === c.params.id && x.hospitalId === hid(c)); if (!t) throw err(404, 'not_found', 'Test not found.');
  db.labTests = db.labTests.filter((x) => x !== t); return null;
});
route('GET /hospital/staff', (c) => {
  need(c, HADMIN.concat(['lab_staff']));
  let list = db.users.filter((u) => u.hospitalId === hid(c));
  if (user(c).role === 'lab_staff') list = list.filter((u) => u.role === 'collector');
  if (c.query.role) list = list.filter((u) => u.role === c.query.role);
  if (c.query.status) list = list.filter((u) => u.status === c.query.status);
  if (c.query.q) list = list.filter((u) => like(u.name, c.query.q!) || like(u.email, c.query.q!) || like(u.phone, c.query.q!));
  return page(list, c.query);
});
route('POST /hospital/staff', (c) => {
  need(c, HADMIN);
  const { name, phone, email, role } = c.body ?? {};
  if (!name?.trim()) throw err(400, 'validation', 'Name is required.', 'name');
  if (!phone && !email) throw err(400, 'validation', 'Give a phone number or an email.', 'phone');
  if (!HOSPITAL_STAFF_ROLES.includes(role)) throw err(400, 'validation', 'Pick a role.', 'role');
  if ((email && db.users.some((u) => u.email === email)) || (phone && db.users.some((u) => u.phone === phone))) throw err(409, 'conflict', 'Someone already uses this phone or email.', email ? 'email' : 'phone');
  const u: T.Staff = { id: nextId(db, 'u'), name, phone: phone || null, email: email || null, role, hospitalId: hid(c), hospitalName: db.hospitals.find((h) => h.id === hid(c))!.name, status: 'active', createdAt: iso(), invitedAt: iso() };
  db.users.push(u); return u;
});
route('PATCH /hospital/staff/:id', (c) => {
  need(c, HADMIN);
  const u = db.users.find((x) => x.id === c.params.id && x.hospitalId === hid(c)); if (!u) throw err(404, 'not_found', 'Staff not found.');
  if (u.id === user(c).id) throw err(400, 'validation', 'You cannot disable your own account.');
  u.status = c.body.status;
  if (u.status === 'disabled') db.sessions.filter((s) => s.userId === u.id).forEach((s) => { s.revoked = true; });
  return u;
});
route('GET /hospital/bookings', (c) => {
  need(c, HADMIN);
  let list = db.bookings.filter((b) => b.hospitalId === hid(c));
  if (c.query.date) list = list.filter((b) => onDay(b, c.query.date!));
  if (c.query.status) list = list.filter((b) => b.status === c.query.status);
  if (c.query.type) list = list.filter((b) => b.type === c.query.type);
  if (c.query.providerId) list = list.filter((b) => b.providerId === c.query.providerId);
  if (c.query.q) { const q = c.query.q; list = list.filter((b) => like(b.code, q) || like(b.patient.name, q) || like(b.patient.phone, q.replace(/\s/g, '')) || like(b.providerName, q)); }
  list.sort((a, b) => b.startsAt.localeCompare(a.startsAt));
  return page(list, c.query);
});
route('GET /hospital/payouts', (c): T.Payouts => {
  need(c, HADMIN);
  const list = db.settlements.filter((s) => s.hospitalId === hid(c)).sort((a, b) => b.periodFrom.localeCompare(a.periodFrom));
  const next = list.find((s) => s.status === 'approved' || s.status === 'draft');
  return { next: next ? { amountPaise: next.netPaise, date: payoutDate(next.periodTo) } : null, settlements: list };
});
route('GET /hospital/settlements/:id/statement.csv', (c) => {
  need(c, HADMIN);
  const s = db.settlements.find((x) => x.id === c.params.id && x.hospitalId === hid(c)); if (!s) throw err(404, 'not_found', 'Statement not found.');
  const rows: (string | number)[][] = [['booking', 'date', 'fee_paise', 'commission_bps', 'refund_paise']];
  for (const l of db.settlementLines[s.id] ?? []) rows.push([l.code, ymd(l.date), l.feePaise, l.commissionBps, l.refundPaise]);
  rows.push([], ['gross_paise', s.grossPaise], ['commission_paise', s.commissionPaise], ['gst_on_commission_paise', s.gstPaise], ['tcs_paise', s.tcsPaise], ['tds_paise', s.tdsPaise], ['refunds_paise', s.refundsPaise], ['net_paise', s.netPaise], ['utr', s.utr ?? '']);
  return { __csv: toCsv(rows) };
});

// ---------------------------------------------------------------- desk
const DESK: Role[] = ['front_desk', 'hospital_admin'];
route('GET /desk/queue', (c): T.QueueResponse => {
  need(c, DESK);
  const h = hid(c); const day = c.query.date || todayYmd();
  let list = db.bookings.filter((b) => b.hospitalId === h && b.type !== 'lab' && onDay(b, day));
  if (c.query.providerId) list = list.filter((b) => b.providerId === c.query.providerId);
  if (c.query.q) list = list.filter((b) => like(b.patient.name, c.query.q!) || like(b.patient.phone, c.query.q!) || like(b.code, c.query.q!));
  return {
    providers: db.providers.filter((p) => p.hospitalId === h && p.status !== 'inactive').map((p) => ({ id: p.id, name: p.name, kind: p.kind, specialty: db.specialties.find((s) => s.id === p.specialtyIds[0])?.name ?? '' })),
    bookings: list.sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
  };
});
route('GET /desk/patients', (c) => {
  need(c, DESK);
  const d = (c.query.phone ?? '').replace(/\D/g, '').slice(-10);
  if (d.length < 10) throw err(400, 'validation', 'Enter a 10-digit mobile number.', 'phone');
  const found = db.patients.filter((p) => p.phone?.replace(/\D/g, '').endsWith(d));
  if (!found.length) throw err(404, 'not_found', 'No customer with this number yet.');
  return found.map(({ ownerUserId: _o, ...p }) => p);
});
route('POST /desk/bookings', (c) => {
  need(c, DESK);
  const b = c.body ?? {};
  const digits = String(b.phone ?? '').replace(/\D/g, '').slice(-10);
  if (digits.length !== 10) throw err(400, 'validation', 'Enter a 10-digit mobile number.', 'phone');
  const prov = scopedProvider(c, b.providerId);
  if (!b.startsAt) throw err(400, 'validation', 'Pick a slot.', 'startsAt');
  const slot = slotsFor(prov.id, ymd(b.startsAt), 'clinic').find((s) => s.startsAt === b.startsAt);
  if (!slot) throw err(409, 'slot_taken', 'That slot was just taken. Pick another.', 'startsAt');
  let patient = b.patientId ? db.patients.find((p) => p.id === b.patientId) : undefined;
  if (!patient) {
    if (!b.name?.trim()) throw err(400, 'validation', 'Patient name is required for a new customer.', 'name');
    const cu: T.User = { id: nextId(db, 'cu'), name: b.name, role: 'customer', phone: `+91${digits}`, status: 'active', createdAt: iso() };
    db.users.push(cu);
    patient = { id: nextId(db, 'pt'), ownerUserId: cu.id, name: b.name, phone: cu.phone, gender: b.gender, age: b.age ? Number(b.age) : undefined, relation: 'self' };
    db.patients.push(patient);
  }
  const lastDone = db.bookings.filter((x) => x.patient.id === patient!.id && x.providerId === prov.id && x.status === 'completed').sort((a, z) => z.startsAt.localeCompare(a.startsAt))[0];
  const free = !!lastDone && (new Date(b.startsAt).getTime() - new Date(lastDone.startsAt).getTime()) / 86400000 <= prov.freeFollowUpDays;
  const fee = free ? 0 : prov.clinicFeePaise;
  const tok = Math.max(0, ...db.bookings.filter((x) => x.providerId === prov.id && onDay(x, ymd(b.startsAt))).map((x) => x.tokenNo ?? 0)) + 1;
  const bk: T.Booking = {
    id: nextId(db, 'bk'), code: CODE_PREFIX[prov.kind === 'dietitian' ? 'diet' : 'doctor'] + String(++db.seq[prov.kind === 'dietitian' ? 'diet' : 'doctor']!), type: prov.kind === 'dietitian' ? 'diet' : 'doctor', mode: 'clinic', status: 'confirmed',
    patient: { id: patient.id, name: patient.name, phone: patient.phone, gender: patient.gender, age: patient.age }, customerId: patient.ownerUserId, hospitalId: prov.hospitalId,
    hospitalName: db.hospitals.find((h) => h.id === prov.hospitalId)!.name, providerId: prov.id, providerName: prov.name, labTestIds: [], startsAt: slot.startsAt, endsAt: slot.endsAt,
    payMode: 'at_clinic', paid: fee === 0, paymentMethod: null, feePaise: fee, platformFeePaise: 0, discountPaise: 0, totalPaise: fee, reason: b.reason || 'Walk-in', tokenNo: tok,
    followUpOfId: free ? lastDone!.id : null, createdAt: iso(), visitCount: 1, hasConsent: false,
  };
  db.bookings.push(bk);
  db.events.push({ id: nextId(db, 'ev'), bookingId: bk.id, from: null, to: 'confirmed', actorUserId: user(c).id, actorName: user(c).name, actorRole: user(c).role, reason: 'Walk-in', at: iso() });
  return bk;
});
route('POST /desk/bookings/:id/check-in', (c) => {
  need(c, DESK);
  const b = scopedBooking(c, c.params.id!);
  const paid = c.body?.paidAtClinic;
  if (b.payMode === 'at_clinic' && !b.paid && b.totalPaise > 0) {
    if (!paid) throw err(400, 'payment_required', `Collect ${b.totalPaise / 100} at the desk before check-in.`, 'paidAtClinic');
    if (paid.amountPaise !== b.totalPaise) throw err(400, 'validation', 'Amount must match the fee.', 'amountPaise');
  }
  transition(b, 'checked_in', actorOf(c));
  if (paid && !b.paid) {
    b.paid = true; b.paymentMethod = paid.method;
    db.payments.push({ id: nextId(db, 'pay'), bookingId: b.id, gateway: 'cash', orderId: `desk_${b.code}`, status: 'captured', amountPaise: paid.amountPaise, method: paid.method, capturedAt: iso() });
  }
  if (!b.tokenNo) b.tokenNo = Math.max(0, ...db.bookings.filter((x) => x.providerId === b.providerId && onDay(x, ymd(b.startsAt))).map((x) => x.tokenNo ?? 0)) + 1;
  return b;
});
route('POST /desk/bookings/:id/no-show', (c) => { need(c, DESK); return transition(scopedBooking(c, c.params.id!), 'no_show', actorOf(c)); });
route('POST /desk/bookings/:id/send-in', (c) => { need(c, DESK); return transition(scopedBooking(c, c.params.id!), 'with_doctor', actorOf(c)); });
route('POST /desk/bookings/:id/reschedule', (c) => {
  need(c, DESK);
  const old = scopedBooking(c, c.params.id!);
  const s = c.body?.startsAt;
  if (!s) throw err(400, 'validation', 'Pick a new slot.', 'startsAt');
  const slot = slotsFor(old.providerId!, ymd(s), old.mode === 'video' ? 'video' : 'clinic').find((x) => x.startsAt === s);
  if (!slot) throw err(409, 'slot_taken', 'That slot is no longer free.', 'startsAt');
  transition(old, 'rescheduled', actorOf(c), `Moved to ${s}`);
  const nb: T.Booking = { ...old, id: nextId(db, 'bk'), code: old.code + 'R', status: 'confirmed', startsAt: slot.startsAt, endsAt: slot.endsAt, rescheduledFromId: old.id, checkedInAt: null, tokenNo: null, createdAt: iso() };
  db.bookings.push(nb);
  db.events.push({ id: nextId(db, 'ev'), bookingId: nb.id, from: null, to: 'confirmed', actorUserId: user(c).id, actorName: user(c).name, actorRole: user(c).role, reason: `Rescheduled from ${old.code}`, at: iso() });
  for (const p of db.payments.filter((p) => p.bookingId === old.id)) db.payments.push({ ...p, id: nextId(db, 'pay'), bookingId: nb.id });
  return { old, booking: nb };
});

// ---------------------------------------------------------------- doctor
const DOC: Role[] = ['doctor', 'dietitian'];
const myProvider = (c: Ctx) => { const p = db.providers.find((x) => x.userId === user(c).id); if (!p) throw err(403, 'forbidden', 'No provider profile is linked to this login.'); return p; };
const myBooking = (c: Ctx, id: string) => { const b = db.bookings.find((x) => x.id === id); if (!b || b.providerId !== myProvider(c).id) throw err(404, 'not_found', 'Booking not found.'); return b; };
route('GET /doctor/queue', (c) => {
  need(c, DOC); const p = myProvider(c);
  return db.bookings.filter((b) => b.providerId === p.id && onDay(b, c.query.date || todayYmd())).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
});
route('POST /doctor/bookings/:id/start', (c) => { need(c, DOC); const b = myBooking(c, c.params.id!); return transition(b, b.mode === 'video' ? 'in_call' : 'with_doctor', actorOf(c)); });
route('POST /doctor/bookings/:id/complete', (c) => { need(c, DOC); return transition(myBooking(c, c.params.id!), 'completed', actorOf(c)); });
route('GET /bookings/:id/video-token', (c) => { need(c, DOC); const b = myBooking(c, c.params.id!); if (b.mode !== 'video') throw err(400, 'not_video', 'Not a video booking.'); return { roomId: b.videoRoomId ?? `room_${b.id}`, token: `mock-video-token.${b.id}` }; });
route('GET /doctor/patients/:pid/history', (c): T.PatientHistory => {
  need(c, DOC); const p = myProvider(c);
  const g = db.grants.find((x) => x.patientId === c.params.pid && x.providerId === p.id && (!x.expiresAt || new Date(x.expiresAt) > now()));
  if (!g) throw err(403, 'no_consent', 'The patient has not shared their records with you.');
  const pt = db.patients.find((x) => x.id === c.params.pid)!;
  const items: T.HistoryItem[] = [];
  for (const rx of db.prescriptions.filter((x) => x.patientId === pt.id)) items.push({ id: rx.id, kind: 'prescription', title: `Prescription · ${rx.diagnosis}`, date: rx.signedAt, summary: rx.medicines.map((m) => m.name).join(', ') });
  for (const r of db.reports.filter((x) => x.patientId === pt.id)) { const b = db.bookings.find((x) => x.id === r.bookingId); items.push({ id: r.id, kind: 'lab_report', title: `Lab report · ${b?.testNames?.join(', ') ?? ''}`, date: r.releasedAt ?? b!.endsAt, summary: `${r.summary.inRange} in range, ${r.summary.flagged.length} flagged`, flagged: r.summary.flagged.length }); }
  for (const d of db.dietPlans.filter((x) => x.patientId === pt.id)) items.push({ id: d.id, kind: 'diet_plan', title: 'Diet plan', date: iso(), summary: d.goals });
  const { ownerUserId: _o, ...brief } = pt;
  return { patient: brief, items: items.sort((a, b) => b.date.localeCompare(a.date)), grantExpiresAt: g.expiresAt ?? null };
});
route('POST /doctor/bookings/:id/prescription', (c) => {
  need(c, ['doctor']); const b = myBooking(c, c.params.id!);
  if (!['with_doctor', 'in_call', 'completed'].includes(b.status)) throw err(409, 'invalid_state', 'Start the consult before writing a prescription.');
  const body = c.body as T.PrescriptionInput;
  if (!body.diagnosis?.trim()) throw err(400, 'validation', 'Diagnosis is required.', 'diagnosis');
  body.medicines.forEach((m, i) => { if (!m.name || !m.dose || !m.frequency || !(m.days > 0)) throw err(400, 'validation', `Medicine ${i + 1} is incomplete.`, `medicines.${i}`); });
  const rx: T.Prescription = { ...body, id: nextId(db, 'rx'), bookingId: b.id, providerId: b.providerId!, patientId: b.patient.id, signedAt: iso(), pdfKey: `rx/${b.code}.pdf` };
  db.prescriptions = db.prescriptions.filter((x) => x.bookingId !== b.id).concat(rx); return rx;
});
route('POST /doctor/bookings/:id/diet-plan', (c) => {
  need(c, ['dietitian']); const b = myBooking(c, c.params.id!);
  if (!['with_doctor', 'in_call', 'completed'].includes(b.status)) throw err(409, 'invalid_state', 'Start the consult first.');
  if (!c.body?.goals?.trim()) throw err(400, 'validation', 'Goals are required.', 'goals');
  const d: T.DietPlan = { ...c.body, id: nextId(db, 'dp'), bookingId: b.id, providerId: b.providerId!, patientId: b.patient.id };
  db.dietPlans = db.dietPlans.filter((x) => x.bookingId !== b.id).concat(d); return d;
});
route('POST /doctor/leave', (c) => { need(c, DOC); return addLeave(c, myProvider(c).id, c.body, true); });

// ---------------------------------------------------------------- lab
const LAB: Role[] = ['lab_staff', 'hospital_admin'];
route('GET /lab/bookings', (c) => {
  need(c, LAB);
  let list = db.bookings.filter((b) => b.hospitalId === hid(c) && b.type === 'lab');
  if (c.query.date) list = list.filter((b) => onDay(b, c.query.date!));
  if (c.query.status) list = list.filter((b) => b.status === c.query.status);
  if (c.query.q) list = list.filter((b) => like(b.code, c.query.q!) || like(b.patient.name, c.query.q!));
  return list.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
});
route('POST /lab/bookings/:id/assign', (c) => {
  need(c, LAB); const b = scopedBooking(c, c.params.id!);
  const col = db.users.find((u) => u.id === c.body?.collectorUserId && u.role === 'collector' && u.hospitalId === b.hospitalId && u.status === 'active');
  if (!col) throw err(400, 'validation', 'Pick an active collector.', 'collectorUserId');
  transition(b, 'collector_assigned', actorOf(c), `Assigned to ${col.name}`);
  b.collectorUserId = col.id; b.collectorName = col.name; return b;
});
route('POST /lab/bookings/:id/status', (c) => {
  need(c, ['lab_staff', 'collector']);
  const b = scopedBooking(c, c.params.id!);
  if (user(c).role === 'collector' && b.collectorUserId !== user(c).id) throw err(404, 'not_found', 'Booking not found.');
  return transition(b, c.body?.to, actorOf(c));
});
route('POST /lab/bookings/:id/report', (c) => {
  need(c, ['lab_staff']); const b = scopedBooking(c, c.params.id!);
  const fd = c.body as FormData;
  const file = fd?.get?.('file') as File | null;
  if (!file) throw err(400, 'validation', 'Attach the report PDF.', 'file');
  let summary: T.LabReportSummary;
  try { summary = JSON.parse(String(fd.get('summary'))); } catch { throw err(400, 'validation', 'Summary is not valid.', 'summary'); }
  transition(b, 'report_ready', actorOf(c));
  const r: T.LabReport = { id: nextId(db, 'rp'), bookingId: b.id, patientId: b.patient.id, fileKey: `reports/${b.code}-${file.name}`, summary, status: 'ready', releasedAt: iso() };
  db.reports.push(r); return r;
});
route('GET /lab/collector/today', (c) => {
  need(c, ['collector', 'lab_staff']);
  return db.bookings.filter((b) => b.type === 'lab' && b.mode === 'home' && b.hospitalId === hid(c) && (user(c).role === 'lab_staff' || b.collectorUserId === user(c).id) && onDay(b, todayYmd()))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
});

// ---------------------------------------------------------------- transport
const clone = <X,>(x: X): X => (x === undefined ? x : structuredClone(x));
export const mockTransport: Transport = async (method, path, opts) => {
  if (import.meta.env.MODE !== 'test') await new Promise((r) => setTimeout(r, 120 + Math.random() * 180));
  const query: Record<string, string> = {};
  for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined && v !== null && v !== '') query[k] = String(v);
  const access = opts.access;
  const sessionId = access?.startsWith('mock.') ? access.slice(5) : null;
  const ses = sessionId ? db.sessions.find((s) => s.id === sessionId && !s.revoked) : undefined;
  const u = ses ? db.users.find((x) => x.id === ses.userId) ?? null : null;
  const cacheKey = method !== 'GET' && opts.idempotencyKey ? `${u?.id}:${method}:${path}:${opts.idempotencyKey}` : null;
  if (cacheKey && idem.has(cacheKey)) return clone(idem.get(cacheKey)!);
  for (const r of routes) {
    if (r.method !== method) continue;
    const m = r.re.exec(path);
    if (!m) continue;
    const params: Record<string, string> = {};
    r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]!); });
    try {
      if (r.auth && (!u || u.status !== 'active')) throw err(401, 'unauthenticated', 'Please sign in again.');
      const body = opts.body instanceof FormData ? opts.body : clone(opts.body);
      const out = r.h({ method, path, params, query, body, user: u });
      if (out && typeof out === 'object' && '__csv' in (out as object)) return { status: 200, body: null, text: (out as { __csv: string }).__csv };
      const res = { status: method === 'POST' && out && path !== '/auth/refresh' && !path.startsWith('/auth/otp') ? 201 : out === null ? 204 : 200, body: clone(out ?? null) };
      if (cacheKey) idem.set(cacheKey, res);
      if (method !== 'GET') persist();
      return res;
    } catch (e) {
      if (e instanceof HttpErr) return { status: e.status, body: { error: { code: e.code, message: e.message, field: e.field, details: clone(e.details) } } };
      throw e;
    }
  }
  return { status: 404, body: { error: { code: 'not_found', message: `No route ${method} ${path}` } } };
};

/** Demo logins for the sign-in screen in mock mode (code is always 123456). */
export const DEMO_ACCOUNTS = [
  { role: 'hospital_admin', label: 'Hospital admin', target: 'admin@lakeshore.in' },
  { role: 'hospital_admin', label: 'Hospital admin (onboarding)', target: 'admin@fortwellness.in' },
  { role: 'front_desk', label: 'Front desk', target: 'desk@lakeshore.in' },
  { role: 'doctor', label: 'Doctor', target: 'anil@lakeshore.in' },
  { role: 'dietitian', label: 'Dietitian', target: 'ann@lakeshore.in' },
  { role: 'lab_staff', label: 'Lab staff', target: 'lab@lakeshore.in' },
  { role: 'collector', label: 'Home collector', target: 'collector@lakeshore.in' },
] as const;
export const DEFAULT_TDS = DEFAULTS.tdsBps;
