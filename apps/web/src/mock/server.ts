// In-memory fake backend that obeys CONTRACT §3, §5, §6, §7 and the shared state machine.
// Enabled with VITE_API_MOCK=1. Every handler is scoped to the caller's hospital.
import { canTransition, CODE_PREFIX, DEFAULTS, nextStatuses, quote, refundFor, STATUS_LABEL, TERMINAL, type BookingStatus, type Role } from '@uh/shared';
import type * as T from '@/api/types';
import type * as W from '@/api/wire';
import type { Transport } from '@/api/http';
import { dayRange, istToUtc, istWeekday, shiftYmd, todayYmd, ymd } from '@/lib/format';
import { settlementTotals } from '@/lib/settlement';
import { toCsv } from '@/lib/csv';
import { HOSPITAL_STAFF_ROLES } from '@/lib/roles';
import { nextId, seed, type DB, type DbPatient } from './db';

export const MOCK_OTP = '123456';
const REFRESH_KEY = 'uh_mock_refresh';

const DB_KEY = 'uh_mock_db_v2';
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
const need = (c: Ctx, roles: Role[]) => { if (!roles.includes(user(c).role)) throw err(403, 'forbidden', 'You cannot do this'); };
const hid = (c: Ctx) => { const h = user(c).hospitalId; if (!h) throw err(403, 'forbidden', 'No hospital on this account.'); return h; };
const outOfScope = () => err(403, 'out_of_scope', 'This belongs to another hospital');
/** Cursor = id of the last item (like the API's paginate()). */
function page<X extends { id: string }>(items: X[], q: Record<string, string>): W.WPage<X> {
  if (q.limit && !(Number(q.limit) >= 1 && Number(q.limit) <= 100)) throw err(400, 'validation_error', 'limit must be 1–100', 'limit');
  const limit = Number(q.limit) || 20;
  const start = q.cursor ? items.findIndex((x) => x.id === q.cursor) + 1 : 0;
  const slice = items.slice(start, start + limit);
  return { items: slice, nextCursor: start + limit < items.length ? slice[slice.length - 1]!.id : null };
}
const like = (s: string | null | undefined, q: string) => !!s && s.toLowerCase().includes(q.toLowerCase());
const findBooking = (c: Ctx, id: string) => {
  const b = db.bookings.find((x) => x.id === id);
  if (!b) throw err(404, 'not_found', 'Booking not found');
  if (b.hospitalId !== user(c).hospitalId) throw outOfScope();
  return b;
};
function ownProvider(c: Ctx, id: string) {
  const p = db.providers.find((x) => x.id === id);
  if (!p) throw err(404, 'not_found', 'Provider not found');
  if (p.hospitalId !== hid(c)) throw outOfScope();
  return p;
}
const onDay = (b: T.Booking, day: string) => { const r = dayRange(day); const t = new Date(b.startsAt); return t >= r.from && t <= r.to; };
const ACTIVE: BookingStatus[] = ['pending_payment', 'confirmed', 'collector_assigned'];
const minsOf = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h! * 60 + m!; };
const istMins = (isoStr: string) => { const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(isoStr)).split(':').map(Number); return h! * 60 + m!; };
const dobFromAge = (age?: number) => (age == null ? null : `${now().getFullYear() - age - 1}-${String(now().getMonth() + 1).padStart(2, '0')}-01`);
const e164 = (p: string) => `+${String(p).replace(/[^\d]/g, '')}`;
const PHONE_RE = /^\+?[1-9][\d\s-]{9,16}$/;

/** bookingDTO() of services/api/src/lib/dto.ts, plus per-endpoint extras. */
function wb(b: T.Booking, role?: Role, extra: Partial<W.WBooking> = {}): W.WBooking {
  const prov = b.providerId ? db.providers.find((p) => p.id === b.providerId) : undefined;
  const h = db.hospitals.find((x) => x.id === b.hospitalId)!;
  return {
    id: b.id, code: b.code, type: b.type, mode: b.mode, status: b.status, statusLabel: STATUS_LABEL[b.status], patientId: b.patient.id, customerId: b.customerId,
    hospitalId: b.hospitalId, branchId: b.branchId ?? null, providerId: b.providerId ?? null, labTestIds: b.labTestIds, startsAt: b.startsAt, endsAt: b.endsAt,
    addressId: null, payMode: b.payMode, feePaise: b.feePaise, platformFeePaise: b.platformFeePaise, discountPaise: b.discountPaise, totalPaise: b.totalPaise,
    paidAtClinic: b.payMode === 'at_clinic' && b.paid, notes: b.reason ?? b.notes ?? null, cancelReason: b.cancelReason ?? null, cancelledBy: b.cancelledBy ?? null,
    followUpOfId: b.followUpOfId ?? null, rescheduledFromId: b.rescheduledFromId ?? null, rescheduleCount: 0, tokenNo: b.tokenNo ?? null, videoRoomId: b.videoRoomId ?? null,
    collectorUserId: b.collectorUserId ?? null, collectorEtaMin: null, createdAt: b.createdAt,
    patient: { id: b.patient.id, name: b.patient.name, relation: b.patient.relation ?? 'self' },
    provider: prov ? { id: prov.id, name: prov.name, kind: prov.kind, qualification: prov.qualification, photoUrl: null } : null,
    hospital: { id: h.id, name: h.name, area: h.area, city: h.city },
    ...(b.labTestIds.length ? { labTests: b.labTestIds.map((i) => db.labTests.find((t) => t.id === i)!).filter(Boolean).map((t) => ({ id: t.id, name: t.name, priceP: t.priceP })) } : {}),
    ...(role ? { nextActions: nextStatuses(b.type, b.mode, b.status, role) } : {}),
    ...extra,
  };
}
const wAddr = (b: T.Booking) => (b.address ? { line1: b.address, area: '', city: '', pincode: '' } : null);
const affected = (b: T.Booking): W.WAffected => ({ id: b.id, code: b.code, startsAt: b.startsAt, mode: b.mode, status: b.status, patientName: b.patient.name });

/** The single gate for every state change (§5). Writes a BookingEvent and runs side effects. */
export function transition(b: T.Booking, to: BookingStatus, actor: { id: string | null; role: Role; name?: string }, reason?: string) {
  const chk = canTransition(b.type, b.mode, b.status, to, actor.role);
  if (!chk.ok) throw err(chk.code === 'forbidden' ? 403 : 409, chk.code, chk.code === 'forbidden' ? `A ${actor.role.replace('_', ' ')} cannot move this booking to ${to}` : `Cannot move from ${b.status} to ${to}`);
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
  }
  return b;
}
const actorOf = (c: Ctx) => ({ id: user(c).id, role: user(c).role, name: user(c).name });

// ---------------------------------------------------------------- slots & conflicts
function slotsFor(providerId: string, day: string, mode: 'clinic' | 'video', blocksOverride?: T.ScheduleBlock[]): W.WSlot[] {
  const wd = istWeekday(istToUtc(day, '12:00'));
  const blocks = (blocksOverride ?? db.schedules.filter((s) => s.providerId === providerId)).filter((s) => s.weekday === wd && s.mode === mode);
  const leaves = db.leaves.filter((l) => l.providerId === providerId);
  const out: W.WSlot[] = [];
  for (const bl of blocks) {
    for (let m = minsOf(bl.start); m + bl.slotMinutes <= minsOf(bl.end); m += bl.slotMinutes) {
      const hh = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      const s = istToUtc(day, hh); const e = new Date(new Date(s).getTime() + bl.slotMinutes * 60000).toISOString();
      const past = new Date(s) < now();
      const onLeave = leaves.some((l) => new Date(s) < new Date(l.to) && new Date(e) > new Date(l.from));
      const booked = db.bookings.filter((b) => b.providerId === providerId && b.startsAt === s && !TERMINAL.includes(b.status)).length;
      out.push({ startsAt: s, endsAt: e, mode, branchId: bl.branchId ?? null, capacity: bl.perSlot, booked, available: !past && !onLeave && booked < bl.perSlot });
    }
  }
  return out.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}
const fitsBlocks = (b: T.Booking, blocks: T.ScheduleBlock[]) => {
  const wd = istWeekday(b.startsAt); const m = istMins(b.startsAt);
  return blocks.some((bl) => bl.weekday === wd && bl.mode === (b.mode === 'video' ? 'video' : 'clinic') && m >= minsOf(bl.start) && m < minsOf(bl.end));
};
const upcomingFor = (providerId: string) => db.bookings.filter((b) => b.providerId === providerId && ACTIVE.includes(b.status) && new Date(b.startsAt) > now());
const cancelAsClinic = (list: T.Booking[], c: Ctx, reason: string) => list.map((b) => transition(b, 'cancelled_by_clinic', actorOf(c), reason).id);
function addLeave(c: Ctx, providerId: string, body: { from: string; to: string; reason?: string }, apply: boolean): W.WLeaveResult {
  if (!body?.from || !body?.to || !(new Date(body.to) > new Date(body.from))) throw err(400, 'validation_error', 'from must be before to', 'to');
  const hit = upcomingFor(providerId).filter((b) => new Date(b.startsAt) < new Date(body.to) && new Date(b.endsAt) > new Date(body.from));
  if (hit.length && !apply) throw err(409, 'affected_bookings', `${hit.length} booking(s) fall in this leave`, undefined, { bookings: hit.map(affected) });
  const leave: T.Leave = { id: nextId(db, 'lv'), providerId, from: body.from, to: body.to, reason: body.reason ?? '' };
  db.leaves.push(leave);
  const cancelled = cancelAsClinic(hit, c, `Doctor on leave${body.reason ? `: ${body.reason}` : ''}`);
  return { id: leave.id, from: leave.from, to: leave.to, reason: leave.reason || null, cancelledBookingIds: cancelled };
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
const userDTO = (u: T.User): W.WUser => ({ id: u.id, phone: u.phone ?? null, email: u.email ?? null, name: u.name, role: u.role, hospitalId: u.hospitalId ?? null, gender: null, dob: null, city: null, profileComplete: true });
const findStaff = (target: string) => {
  const t = target.trim().toLowerCase();
  const digits = t.replace(/\D/g, '');
  return db.users.find((u) => u.role !== 'customer' && ((u.email && u.email.toLowerCase() === t) || (u.phone && digits.length >= 10 && u.phone.replace(/\D/g, '').endsWith(digits.slice(-10)))));
};
/** sendOtp() of services/api/src/services/otp.ts (purpose sign_in or desk_consent). */
function sendOtp(userId: string, target: string, channel: T.OtpChannel, deliveredTo: string, purpose: string, hospitalId?: string): W.WOtpSend {
  const t = Date.now();
  const recent = db.otps.filter((o) => o.target === target && t - o.createdAt < 3600_000);
  const last = recent[recent.length - 1];
  if (last && t - last.createdAt < 30_000) { const wait = Math.ceil((30_000 - (t - last.createdAt)) / 1000); throw err(429, 'resend_too_soon', `Please wait ${wait}s before asking for a new code`, undefined, { retryAfterSec: wait }); }
  if (recent.length >= 5) throw err(429, 'otp_limit', 'Too many codes requested. Try again in an hour.');
  const o = { id: nextId(db, 'otp'), target, channel, userId, attempts: 0, createdAt: t, expiresAt: t + 5 * 60_000, purpose, hospitalId } as DB['otps'][number];
  db.otps.push(o);
  return { challengeId: o.id, channel, deliveredTo, expiresAt: new Date(o.expiresAt).toISOString(), resendAfterSec: 30 };
}
function verifyOtp(challengeId: string, code: string, purpose: string, hospitalId?: string) {
  const o = db.otps.find((x) => x.id === challengeId) as (DB['otps'][number] & { purpose?: string; hospitalId?: string }) | undefined;
  if (!o || o.consumedAt || (o.purpose ?? 'sign_in') !== purpose || (hospitalId && o.hospitalId !== hospitalId)) throw err(400, 'invalid_challenge', 'This code is no longer valid. Ask for a new one.');
  if (Date.now() > o.expiresAt) throw err(400, 'otp_expired', 'This code has expired. Ask for a new one.');
  if (o.attempts >= 5) throw err(429, 'too_many_attempts', 'Too many wrong tries. Ask for a new code.');
  if (!/^\d{6}$/.test(String(code))) throw err(400, 'validation_error', 'Enter the 6-digit code', 'code');
  if (String(code) !== MOCK_OTP) {
    o.attempts++;
    const left = 5 - o.attempts;
    throw err(400, 'invalid_code', left > 0 ? `Wrong code. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Wrong code. Ask for a new one.', 'code', { attemptsLeft: left });
  }
  o.consumedAt = Date.now();
  return o;
}
const mask = (t: string) => (t.includes('@') ? t.replace(/^(.).*(@.*)$/, '$1***$2') : t.replace(/^(\+\d{2})\d+(\d{3})$/, '$1•••••$2'));
route('POST /auth/otp/send', (c) => {
  const { target, channel = 'whatsapp' } = c.body ?? {};
  if (!target || typeof target !== 'string') throw err(400, 'validation_error', 'Enter your phone number or email', 'target');
  const u = findStaff(target);
  if (!u) throw err(404, 'not_found', 'No staff account uses this phone or email. Ask your admin to invite you.', 'target');
  if (u.status === 'disabled') throw err(403, 'account_disabled', 'This account has been disabled. Ask your admin.');
  if (channel === 'whatsapp' && target.includes('@')) throw err(400, 'phone_required', 'WhatsApp codes need a phone number', 'target');
  if (channel === 'email' && !u.email) throw err(400, 'email_required', 'Enter the email address to send the code to', 'email');
  if (channel === 'whatsapp' && u.phone?.endsWith('0005')) throw err(502, 'channel_failed', 'We could not send the code on WhatsApp. Try email instead.');
  return sendOtp(u.id, target.trim().toLowerCase(), channel, mask(channel === 'email' ? u.email! : u.phone!), 'sign_in');
}, false);
const issue = (userId: string) => {
  const s = { id: nextId(db, 'ses'), userId };
  db.sessions.push(s);
  refreshCookie = s.id; try { sessionStorage.setItem(REFRESH_KEY, s.id); } catch { /* */ }
  return { access: `mock.${s.id}`, refresh: `r.${s.id}`, accessExpiresIn: 900 };
};
route('POST /auth/otp/verify', (c) => {
  const o = verifyOtp(c.body?.challengeId, c.body?.code, 'sign_in');
  return { ...issue(o.userId), user: userDTO(db.users.find((u) => u.id === o.userId)!), isNew: false } satisfies W.WAuth;
}, false);
route('POST /auth/refresh', () => {
  const s = db.sessions.find((x) => x.id === refreshCookie && !x.revoked);
  if (!s) throw err(401, 'unauthorized', 'No refresh token');
  const u = db.users.find((x) => x.id === s.userId);
  if (!u || u.status !== 'active') throw err(401, 'unauthorized', 'Session expired');
  s.revoked = true;
  return { ...issue(s.userId), user: userDTO(u), isNew: false };
}, false);
route('POST /auth/logout', () => {
  const s = db.sessions.find((x) => x.id === refreshCookie); if (s) s.revoked = true;
  refreshCookie = null; try { sessionStorage.removeItem(REFRESH_KEY); } catch { /* */ }
  return { ok: true };
}, false);
route('GET /me', (c): W.WMe => { const h = db.hospitals.find((x) => x.id === user(c).hospitalId); return { ...userDTO(user(c)), hospital: h ? { id: h.id, name: h.name, status: h.status, type: h.type } : null }; });

// ---------------------------------------------------------------- catalog
route('GET /specialties', () => ({ items: db.specialties.map((s) => ({ ...s, icon: null })), nextCursor: null }), false);
const DIET_VIDEOS: T.DietVideo[] = [
  ['Ragi dosa', 'Karnataka', ['diabetes', 'veg']], ['Kerala fish curry, less oil', 'Kerala', ['heart', 'nonveg']], ['Moong dal chilla', 'North', ['weight', 'veg']],
  ['Avial', 'Kerala', ['veg']], ['Sprouts poha', 'Maharashtra', ['weight', 'veg']], ['Sambar with red rice', 'Kerala', ['diabetes', 'veg']], ['Oats upma', 'South', ['weight', 'veg']],
  ['Light chicken stew', 'Kerala', ['nonveg']], ['Methi thepla', 'Gujarat', ['diabetes', 'veg']], ['Sunday meal prep: 5 lunches', 'South', ['weight']],
].map(([d, r, t], i) => ({ id: `dv_${i + 1}`, title: `${d} in 10 minutes`, dishName: d as string, region: r as string, dietTags: t as string[], youtubeId: `uhdiet${i + 1}`, durationSec: 300 + i * 40 }));
route('GET /diet/videos', (c) => page(DIET_VIDEOS.filter((v) => !c.query.q || like(v.title, c.query.q) || v.dietTags.includes(c.query.q)), c.query), false);
route('GET /providers/:id/slots', (c) => {
  if (!db.providers.some((p) => p.id === c.params.id)) throw err(404, 'not_found', 'Provider not found');
  const date = c.query.date || todayYmd();
  return { date, slots: slotsFor(c.params.id!, date, (c.query.mode as 'clinic' | 'video') || 'clinic') };
}, false);

// ---------------------------------------------------------------- hospital (§7, scoped)
const HADMIN: Role[] = ['hospital_admin'];
const STAFF_READ: Role[] = ['hospital_admin', 'front_desk', 'lab_staff'];
function onboardingState(h: string): W.WOnboarding {
  const ob = db.onboarding[h] ?? (db.onboarding[h] = { completed: [], draft: {} });
  const hosp = db.hospitals.find((x) => x.id === h)!;
  const docs = db.documents.filter((d) => d.hospitalId === h);
  const has = (k: string) => docs.some((d) => d.kind === k && d.status !== 'rejected');
  const steps = [
    { step: 1, key: 'details', title: 'Hospital details', done: ob.completed.includes(1) },
    { step: 2, key: 'licences', title: 'Licences and registrations', done: has('clinical_establishment') || (hosp.type === 'lab' && has('lab_accreditation')) },
    { step: 3, key: 'doctors', title: 'Doctors', done: hosp.type === 'lab' ? true : db.providers.some((p) => p.hospitalId === h) },
    { step: 4, key: 'lab', title: 'Lab', done: ob.completed.includes(4) },
    { step: 5, key: 'bank', title: 'Bank and GST', done: !!(hosp.gstin && hosp.pan) },
    { step: 6, key: 'agreement', title: 'Agreement', done: ob.completed.includes(6) },
  ];
  return {
    hospital: { id: hosp.id, name: hosp.name, slug: hosp.slug, type: hosp.type, status: hosp.status, city: hosp.city, area: hosp.area, gstin: hosp.gstin ?? null, pan: hosp.pan ?? null, bankLinked: !!hosp.bankAccountRef, bankLast4: (hosp as { bankLast4?: string }).bankLast4 ?? (hosp.bankAccountRef ? '4821' : null), bankName: (hosp as { bankName?: string }).bankName ?? (hosp.bankAccountRef ? 'HDFC' : null), rejectReason: null, commissionBps: hosp.commissionBps },
    steps, drafts: Object.fromEntries(Object.entries(ob.draft ?? {}).filter(([k]) => /^\d$/.test(k))) as Record<string, Record<string, unknown>>, documents: docs.map((d) => ({ id: d.id, kind: d.kind, fileName: d.fileName ?? null, status: d.status, expiresAt: d.expiresAt ?? null, note: d.note ?? null })),
  };
}
const v = (cond: unknown, msg: string, field: string) => { if (!cond) throw err(400, 'validation_error', msg, field); };
route('GET /hospital/onboarding', (c) => { need(c, HADMIN); return onboardingState(hid(c)); });
route('PUT /hospital/onboarding/:step', (c) => {
  need(c, HADMIN);
  const h = hid(c); const step = Number(c.params.step); const b = c.body ?? {};
  if (!(step >= 1 && step <= 6)) throw err(400, 'validation_error', 'Unknown step', 'step');
  const hosp = db.hospitals.find((x) => x.id === h)!;
  if (hosp.status === 'in_review') throw err(422, 'in_review', 'Your application is being reviewed; changes are locked');
  const ob = db.onboarding[h] ?? (db.onboarding[h] = { completed: [], draft: {} });
  if (['1', 'true'].includes(c.query.draft ?? '')) {
    if (JSON.stringify(b).length > 20_000) throw err(400, 'draft_too_large', 'Draft is too large');
    const { bank: _bank, ...rest } = b; // stripBank(): account numbers are never stored in drafts
    ob.draft[String(step)] = rest;
    return onboardingState(h);
  }
  delete ob.draft[String(step)];
  if (step === 1) {
    v(typeof b.name === 'string' && b.name.trim().length >= 2, 'Hospital name is required', 'name');
    v(['hospital', 'clinic', 'lab', 'diet_center'].includes(b.type), 'Pick a type', 'type');
    v(b.city && b.area, 'City and area are required', 'city');
    Object.assign(hosp, { name: b.name, type: b.type, city: b.city, area: b.area, about: b.about ?? hosp.about });
  } else if (step === 2) {
    v(Array.isArray(b.documents) && b.documents.length, 'Add at least one document', 'documents');
  } else if (step === 4) {
    v(typeof b.offersLab === 'boolean', 'offersLab is required', 'offersLab');
    for (const p of b.homePincodes ?? []) v(/^\d{6}$/.test(p), `Pincode ${p} is not 6 digits`, 'homePincodes');
  } else if (step === 5) {
    v(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(String(b.gstin ?? '')), 'Invalid GSTIN', 'gstin');
    v(/^[A-Z]{5}\d{4}[A-Z]$/.test(String(b.pan ?? '')), 'Invalid PAN', 'pan');
    if (b.bank !== undefined) {
      v(typeof b.bank?.accountHolder === 'string' && b.bank.accountHolder.trim().length >= 2, 'Account holder name is required', 'bank.accountHolder');
      v(/^\d{9,18}$/.test(String(b.bank?.accountNumber ?? '')), 'Account number must be 9–18 digits', 'bank.accountNumber');
      v(/^[A-Z]{4}0[A-Z0-9]{6}$/.test(String(b.bank?.ifsc ?? '').toUpperCase()), 'Invalid IFSC', 'bank.ifsc');
      // Real API: sent to Razorpay to create the linked account; only account id, bank name and last 4 are kept.
      const ext = hosp as T.Hospital & { bankLast4?: string; bankName?: string };
      hosp.bankAccountRef = `acc_${h.replace(/\W/g, '')}${db.n}`; ext.bankLast4 = String(b.bank.accountNumber).slice(-4); ext.bankName = String(b.bank.ifsc).slice(0, 4).toUpperCase();
    }
    hosp.gstin = b.gstin; hosp.pan = b.pan;
  } else if (step === 6) {
    v(b.acceptAgreement === true, 'Accept the partner agreement', 'acceptAgreement');
    v(typeof b.signatoryName === 'string' && b.signatoryName.trim().length >= 2, 'Signatory name is required', 'signatoryName');
    const missing = onboardingState(h).steps.filter((s) => s.step < 6 && !s.done).map((s) => s.title);
    if (missing.length) throw err(422, 'onboarding_incomplete', `Finish these first: ${missing.join(', ')}`, undefined, { missing });
    hosp.status = 'in_review';
  }
  if (!ob.completed.includes(step)) ob.completed.push(step);
  return onboardingState(h);
});
route('POST /uploads/presign', (c) => {
  v(['partner_document', 'lab_report', 'provider_photo', 'hospital_photo'].includes(c.body?.purpose), 'Unknown purpose', 'purpose');
  v(['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(c.body?.contentType), 'Unsupported file type', 'contentType');
  const key = `${c.body.purpose}/${user(c).hospitalId ?? user(c).id}/${Date.now()}-${c.body.fileName ?? 'file'}`;
  return { key, uploadUrl: `mock://upload/${key}`, method: 'PUT', headers: { 'content-type': c.body.contentType }, expiresInSec: 300 } satisfies W.WPresign;
});
route('POST /hospital/documents', (c) => {
  need(c, HADMIN);
  const h = hid(c);
  if (!String(c.body?.fileKey ?? '').includes(`/${h}/`)) throw err(403, 'out_of_scope', 'That file was not uploaded by your hospital');
  const d: T.PartnerDocument = { id: nextId(db, 'doc'), hospitalId: h, kind: c.body.kind, fileKey: c.body.fileKey, fileName: c.body.fileName, status: 'uploaded', expiresAt: c.body.expiresAt ?? null, note: null, uploadedAt: iso() };
  db.documents.push(d);
  return { id: d.id, kind: d.kind, status: d.status };
});
route('GET /hospital/documents', (c) => { need(c, HADMIN); return { items: onboardingState(hid(c)).documents, nextCursor: null }; });
route('GET /hospital/dashboard', (c): W.WDashboard => {
  need(c, STAFF_READ);
  const h = hid(c); const day = todayYmd();
  const todays = db.bookings.filter((b) => b.hospitalId === h && onDay(b, day));
  const byStatus: Record<string, number> = {};
  for (const b of todays) byStatus[b.status] = (byStatus[b.status] ?? 0) + 1;
  const wkStart = (() => { const wd = istWeekday(istToUtc(day, '12:00')); return dayRange(shiftYmd(day, -((wd + 6) % 7))).from; })();
  const weekGross = db.bookings.filter((b) => b.hospitalId === h && b.paid && new Date(b.startsAt) >= wkStart && ['completed', 'report_ready'].includes(b.status)).reduce((a, b) => a + b.feePaise - b.discountPaise, 0);
  const last = db.settlements.filter((s) => s.hospitalId === h).sort((a, b) => b.periodFrom.localeCompare(a.periodFrom))[0];
  const hosp = db.hospitals.find((x) => x.id === h)!;
  return {
    hospital: { name: hosp.name, status: hosp.status, reviewFlag: !!hosp.review },
    today: { bookings: todays.filter((b) => !['payment_failed', 'rescheduled', 'pending_payment'].includes(b.status)).length, byStatus },
    weekGrossPaise: weekGross, unsettledPaise: Math.round(weekGross * 0.88),
    lastSettlement: last ? { id: last.id, periodFrom: last.periodFrom, netPaise: last.netPaise, status: last.status } : null, rating: 4.6,
  };
});
const providerDTO = (p: T.Provider): W.WProvider => ({ ...p, userId: p.userId ?? null, about: p.about ?? null, photoUrl: p.photoUrl ?? null });
route('GET /hospital/providers', (c) => {
  need(c, STAFF_READ);
  let list = db.providers.filter((p) => p.hospitalId === hid(c));
  if (c.query.q) list = list.filter((p) => like(p.name, c.query.q!));
  if (c.query.kind) list = list.filter((p) => p.kind === c.query.kind);
  if (c.query.status) list = list.filter((p) => p.status === c.query.status);
  return page([...list].sort((a, b) => a.name.localeCompare(b.name)).map(providerDTO), c.query);
});
route('GET /hospital/providers/:id', (c) => { need(c, STAFF_READ); const p = ownProvider(c, c.params.id!); return { ...providerDTO(p), schedule: db.schedules.filter((s) => s.providerId === p.id) }; });
const validateProvider = (b: Partial<T.ProviderInput>, partial: boolean) => {
  if (!partial || b.name !== undefined) v(b.name && b.name.trim().length >= 2, 'Name is required', 'name');
  if (!partial || b.qualification !== undefined) v(b.qualification && b.qualification.trim().length >= 2, 'Qualification is required', 'qualification');
  if (!partial || b.registrationNo !== undefined) v(b.registrationNo && b.registrationNo.trim().length >= 2, 'Registration number is required', 'registrationNo');
  for (const k of ['clinicFeePaise', 'videoFeePaise'] as const) if (b[k] !== undefined) v(Number.isInteger(b[k]) && b[k]! >= 0, 'Fee must be whole paise', k);
  for (const s of b.specialtyIds ?? []) if (!db.specialties.some((x) => x.id === s)) throw err(400, 'unknown_specialty', 'Unknown specialty', 'specialtyIds');
};
route('POST /hospital/providers', (c) => {
  need(c, HADMIN); validateProvider(c.body, false);
  const { phone: _p, email: _e, ...b } = c.body;
  const p: T.Provider = { experienceYears: 0, languages: ['en'], specialtyIds: [], clinicFeePaise: 0, videoFeePaise: 0, freeFollowUpDays: 7, status: 'active', ...b, id: nextId(db, 'pr'), hospitalId: hid(c), ratingAvg: 0, ratingCount: 0, userId: null, photoUrl: null };
  db.providers.push(p); return providerDTO(p);
});
route('PATCH /hospital/providers/:id', (c) => {
  need(c, HADMIN);
  const { kind: _k, phone: _p, email: _e, ...b } = c.body ?? {};
  validateProvider(b, true);
  return providerDTO(Object.assign(ownProvider(c, c.params.id!), b));
});
route('DELETE /hospital/providers/:id', (c) => { need(c, HADMIN); ownProvider(c, c.params.id!).status = 'inactive'; return { ok: true }; });
const scheduleDTO = (s: T.ScheduleBlock & { id: string }): W.WScheduleRow => ({ id: s.id, weekday: s.weekday, start: s.start, end: s.end, mode: s.mode, slotMinutes: s.slotMinutes, perSlot: s.perSlot, branchId: s.branchId ?? null });
route('GET /hospital/providers/:id/schedule', (c): W.WSchedule => {
  need(c, STAFF_READ); const p = ownProvider(c, c.params.id!);
  return {
    week: db.schedules.filter((s) => s.providerId === p.id).sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start)).map(scheduleDTO),
    leaves: db.leaves.filter((l) => l.providerId === p.id && new Date(l.to) > now()).sort((a, b) => a.from.localeCompare(b.from)).map((l) => ({ id: l.id, from: l.from, to: l.to, reason: l.reason || null })),
  };
});
route('PUT /hospital/providers/:id/schedule', (c) => {
  need(c, HADMIN); const p = ownProvider(c, c.params.id!);
  const week: T.ScheduleBlock[] = (c.body?.week ?? []).map((w: T.ScheduleBlock) => ({ ...w, slotMinutes: w.slotMinutes ?? 15, perSlot: w.perSlot ?? 1, branchId: w.branchId ?? null }));
  for (const b of week) {
    v(b.weekday >= 0 && b.weekday <= 6, 'Bad weekday', 'week');
    v(/^\d{2}:\d{2}$/.test(b.start) && /^\d{2}:\d{2}$/.test(b.end), 'Use HH:MM', 'week');
    v(b.slotMinutes >= 5 && b.slotMinutes <= 120, 'Slot length must be 5–120 minutes', 'week');
    v(b.perSlot >= 1 && b.perSlot <= 20, 'Patients per slot must be 1–20', 'week');
  }
  for (const d of [0, 1, 2, 3, 4, 5, 6]) {
    const rows = week.filter((w) => w.weekday === d).sort((x, y) => x.start.localeCompare(y.start));
    for (let i = 1; i < rows.length; i++) if (rows[i]!.start < rows[i - 1]!.end) throw err(400, 'overlapping_hours', `Hours overlap on weekday ${d}`, 'week');
  }
  const hit = upcomingFor(p.id).filter((b) => !fitsBlocks(b, week));
  if (hit.length && !['1', 'true'].includes(c.query.apply ?? '')) throw err(409, 'affected_bookings', `${hit.length} booking(s) fall outside the new hours`, undefined, { bookings: hit.map(affected) });
  db.schedules = db.schedules.filter((s) => s.providerId !== p.id).concat(week.map((b) => ({ ...b, id: nextId(db, 'sch'), providerId: p.id })));
  const cancelled = cancelAsClinic(hit, c, 'Doctor schedule changed');
  return { week: db.schedules.filter((s) => s.providerId === p.id).map(scheduleDTO), cancelledBookingIds: cancelled };
});
route('POST /hospital/providers/:id/leave', (c) => { need(c, HADMIN); ownProvider(c, c.params.id!); return addLeave(c, c.params.id!, c.body, ['1', 'true'].includes(c.query.apply ?? '')); });
route('GET /hospital/providers/:id/leave', (c) => {
  need(c, STAFF_READ); const p = ownProvider(c, c.params.id!);
  return { items: db.leaves.filter((l) => l.providerId === p.id && new Date(l.to) > now()).sort((a, b) => a.from.localeCompare(b.from))
    .map((l) => ({ id: l.id, from: l.from, to: l.to, reason: l.reason || null, started: new Date(l.from) <= now(), createdAt: l.from })), nextCursor: null };
});
route('DELETE /hospital/providers/:id/leave/:leaveId', (c) => {
  need(c, HADMIN); const p = ownProvider(c, c.params.id!);
  const l = db.leaves.find((x) => x.id === c.params.leaveId);
  if (!l || l.providerId !== p.id) throw err(404, 'not_found', 'Leave not found');
  if (new Date(l.from) <= now()) throw err(409, 'leave_started', 'This leave has already started and cannot be removed');
  db.leaves = db.leaves.filter((x) => x !== l); return { ok: true };
});
type DbTest = T.LabTest & { active?: boolean };
const labTestDTO = (t: DbTest): W.WLabTest => ({ id: t.id, name: t.name, code: t.code, includes: t.includes, sampleType: t.sampleType, fastingHours: t.fastingHours, priceP: t.priceP, homeCollection: t.homeCollection, tatHours: t.tatHours, active: t.active !== false });
const ownTest = (c: Ctx, id: string) => { const t = db.labTests.find((x) => x.id === id) as DbTest | undefined; if (!t) throw err(404, 'not_found', 'Lab test not found'); if (t.hospitalId !== hid(c)) throw outOfScope(); return t; };
route('GET /hospital/lab-tests', (c) => {
  need(c, STAFF_READ);
  let list = db.labTests.filter((t) => t.hospitalId === hid(c));
  if (c.query.q) list = list.filter((t) => like(t.name, c.query.q!));
  return page([...list].sort((a, b) => a.name.localeCompare(b.name)).map(labTestDTO), c.query);
});
const validateTest = (b: Partial<T.LabTestInput>, partial: boolean) => {
  if (!partial || b.name !== undefined) v(b.name && b.name.trim().length >= 2, 'Test name is required', 'name');
  if (!partial || b.code !== undefined) v(b.code && b.code.trim().length >= 1, 'Code is required', 'code');
  if (!partial || b.priceP !== undefined) v(Number.isInteger(b.priceP) && b.priceP! >= 0, 'Price must be whole paise', 'priceP');
};
route('POST /hospital/lab-tests', (c) => { need(c, HADMIN); validateTest(c.body, false); const t: DbTest = { includes: [], fastingHours: 0, homeCollection: false, tatHours: 24, ...c.body, id: nextId(db, 'lt'), hospitalId: hid(c), active: true }; db.labTests.push(t); return labTestDTO(t); });
route('GET /hospital/lab-tests/:id', (c) => { need(c, STAFF_READ); return labTestDTO(ownTest(c, c.params.id!)); });
route('PATCH /hospital/lab-tests/:id', (c) => { need(c, HADMIN); validateTest(c.body, true); return labTestDTO(Object.assign(ownTest(c, c.params.id!), c.body)); });
route('DELETE /hospital/lab-tests/:id', (c) => { need(c, HADMIN); ownTest(c, c.params.id!).active = false; return { ok: true }; });
const staffDTO = (u: T.User): W.WStaff => ({ id: u.id, name: u.name, phone: u.phone ?? null, email: u.email ?? null, role: u.role, status: u.status, createdAt: u.createdAt });
route('GET /hospital/staff', (c) => {
  need(c, HADMIN);
  let list = db.users.filter((u) => u.hospitalId === hid(c));
  if (c.query.role) list = list.filter((u) => u.role === c.query.role);
  return page(list.map(staffDTO), c.query);
});
route('POST /hospital/staff', (c) => {
  need(c, HADMIN);
  const { name, phone, email, role } = c.body ?? {};
  v(name?.trim(), 'Name is required', 'name');
  v(phone || email, 'Phone or email is required', 'phone');
  if (phone) v(/^\+?[1-9]\d{9,14}$/.test(phone), 'Phone number must be in international format, e.g. +919876543210', 'phone');
  v(HOSPITAL_STAFF_ROLES.includes(role), 'Pick a role', 'role');
  const ph = phone ? e164(phone) : undefined;
  if ((email && db.users.some((u) => u.email === email)) || (ph && db.users.some((u) => u.phone === ph))) throw err(409, 'user_exists', 'That phone or email already has an account');
  const u: T.User = { id: nextId(db, 'u'), name, phone: ph ?? null, email: email || null, role, hospitalId: hid(c), hospitalName: db.hospitals.find((h) => h.id === hid(c))!.name, status: 'active', createdAt: iso() };
  db.users.push(u); return staffDTO(u);
});
const setStaff = (status: 'active' | 'disabled') => (c: Ctx) => {
  need(c, HADMIN);
  const u = db.users.find((x) => x.id === c.params.id);
  if (!u) throw err(404, 'not_found', 'User not found');
  if (u.hospitalId !== hid(c)) throw outOfScope();
  if (u.id === user(c).id) throw err(422, 'self', 'You cannot change your own access');
  u.status = status;
  if (status === 'disabled') db.sessions.filter((s) => s.userId === u.id).forEach((s) => { s.revoked = true; });
  return staffDTO(u);
};
route('POST /hospital/staff/:id/disable', setStaff('disabled'));
route('POST /hospital/staff/:id/enable', setStaff('active'));
route('GET /hospital/bookings', (c) => {
  need(c, STAFF_READ);
  let list = db.bookings.filter((b) => b.hospitalId === hid(c));
  if (c.query.date) list = list.filter((b) => onDay(b, c.query.date!));
  if (c.query.status) list = list.filter((b) => b.status === c.query.status);
  if (c.query.type) list = list.filter((b) => b.type === c.query.type);
  if (c.query.providerId) list = list.filter((b) => b.providerId === c.query.providerId);
  if (c.query.q) { const q = c.query.q; list = list.filter((b) => like(b.code, q) || like(b.patient.name, q) || like(b.patient.phone, q.replace(/\s/g, ''))); }
  list.sort((a, b) => b.startsAt.localeCompare(a.startsAt) || b.id.localeCompare(a.id));
  return page(list.map((b) => wb(b, user(c).role)), c.query);
});
const settlementDTO = (s: T.Settlement): W.WSettlement => ({ ...s, bookingCount: s.bookings, adjustmentsPaise: 0 });
route('GET /hospital/payouts', (c): W.WPayouts => {
  need(c, HADMIN);
  const list = db.settlements.filter((s) => s.hospitalId === hid(c)).sort((a, b) => b.periodFrom.localeCompare(a.periodFrom));
  return { unsettledPaise: 0, ...page(list.map(settlementDTO), c.query) };
});
route('GET /hospital/settlements/:id/statement.csv', (c) => {
  need(c, HADMIN);
  const s = db.settlements.find((x) => x.id === c.params.id);
  if (!s) throw err(404, 'not_found', 'Settlement not found');
  if (s.hospitalId !== hid(c)) throw outOfScope();
  const rows: (string | number)[][] = [['booking', 'date', 'fee_paise', 'commission_bps', 'refund_paise']];
  for (const l of db.settlementLines[s.id] ?? []) rows.push([l.code, ymd(l.date), l.feePaise, l.commissionBps, l.refundPaise]);
  rows.push([], ['gross_paise', s.grossPaise], ['commission_paise', s.commissionPaise], ['gst_on_commission_paise', s.gstPaise], ['tcs_paise', s.tcsPaise], ['tds_paise', s.tdsPaise], ['refunds_paise', s.refundsPaise], ['net_paise', s.netPaise], ['utr', s.utr ?? '']);
  return { __csv: toCsv(rows) };
});

// ---------------------------------------------------------------- desk (privacy-scoped walk-in lookup)
const DESK: Role[] = ['front_desk', 'hospital_admin'];
const maskName = (n: string | null) => (n ?? '').trim().split(/\s+/).filter(Boolean).map((w) => `${w[0]}***`).join(' ') || null;
/** What this hospital may see of a customer's family: everyone (consent) or patients with a booking here. */
function visibility(hospitalId: string, customerUserId: string) {
  const g = db.access.find((a) => a.hospitalId === hospitalId && a.customerUserId === customerUserId);
  const all = !!g && new Date(g.expiresAt) > now();
  const bookedHere = new Map<string, { visits: number; last: string | null }>();
  for (const b of db.bookings.filter((x) => x.hospitalId === hospitalId && x.customerId === customerUserId)) {
    const cur = bookedHere.get(b.patient.id) ?? { visits: 0, last: null };
    if (['completed', 'report_ready'].includes(b.status)) cur.visits++;
    if (!cur.last || b.startsAt > cur.last) cur.last = b.startsAt;
    bookedHere.set(b.patient.id, cur);
  }
  return { all, bookedHere };
}
const deskPatient = (p: DbPatient, v?: { visits: number; last: string | null }): W.WDeskPatient => ({ id: p.id, name: p.name, relation: p.relation ?? 'self', gender: p.gender ?? null, dob: dobFromAge(p.age), ...(v ? { visitsHere: v.visits, lastVisitHere: v.last } : {}) });
const customerByPhone = (phone: string) => db.users.find((u) => u.phone === phone && u.role === 'customer' && u.status === 'active');
route('GET /desk/queue', (c): W.WQueue => {
  need(c, DESK);
  const h = hid(c); const date = c.query.date || todayYmd();
  let list = db.bookings.filter((b) => b.hospitalId === h && !!b.providerId && onDay(b, date) && !['payment_failed', 'rescheduled', 'pending_payment'].includes(b.status));
  if (c.query.providerId) list = list.filter((b) => b.providerId === c.query.providerId);
  list.sort((a, b) => a.startsAt.localeCompare(b.startsAt) || (a.tokenNo ?? 0) - (b.tokenNo ?? 0));
  const counts: Record<string, number> = {};
  for (const b of list) counts[b.status] = (counts[b.status] ?? 0) + 1;
  return { date, counts, items: list.map((b) => wb(b, user(c).role, { customerPhone: db.users.find((u) => u.id === b.customerId)?.phone ?? null })), nextCursor: null };
});
route('GET /desk/patients', (c): W.WDeskLookup => {
  need(c, DESK); const h = hid(c);
  v(PHONE_RE.test(c.query.phone ?? ''), 'Enter a valid phone number', 'phone');
  const u = customerByPhone(e164(c.query.phone!));
  if (!u) return { exists: false, customer: null, consent: false, items: [], nextCursor: null };
  const vis = visibility(h, u.id);
  const all = db.patients.filter((p) => p.ownerUserId === u.id);
  const shown = vis.all ? all : all.filter((p) => vis.bookedHere.has(p.id));
  const known = vis.all || vis.bookedHere.size > 0;
  return {
    exists: true, consent: vis.all,
    customer: { maskedName: maskName(u.name), ...(known ? { id: u.id, name: u.name, phone: u.phone } : {}) },
    items: shown.map((p) => deskPatient(p, vis.bookedHere.get(p.id) ?? { visits: 0, last: null })),
    hiddenFamilyMembers: vis.all ? 0 : all.length - shown.length, nextCursor: null,
  };
});
route('POST /desk/patients/consent', (c) => {
  need(c, DESK); const h = hid(c);
  v(PHONE_RE.test(c.body?.phone ?? ''), 'Enter a valid phone number', 'phone');
  const phone = e164(c.body.phone);
  const u = customerByPhone(phone);
  if (!u) throw err(404, 'not_found', 'Customer not found');
  const channel: T.OtpChannel = c.body.channel ?? 'whatsapp';
  if (channel === 'email' && !u.email) throw err(400, 'email_required', 'This customer has no email on file. Use WhatsApp.', 'channel');
  return sendOtp(u.id, `consent:${h}:${phone}`, channel, mask(channel === 'email' ? u.email! : phone), 'desk_consent', h);
});
route('POST /desk/patients/consent/verify', (c) => {
  need(c, DESK); const h = hid(c);
  const o = verifyOtp(c.body?.challengeId, c.body?.code, 'desk_consent', h);
  const u = db.users.find((x) => x.id === o.userId)!;
  db.access = db.access.filter((a) => !(a.hospitalId === h && a.customerUserId === u.id));
  db.access.push({ hospitalId: h, customerUserId: u.id, expiresAt: new Date(now().getTime() + 365 * 86400000).toISOString() });
  return { exists: true, consent: true, customer: { id: u.id, name: u.name, phone: u.phone, maskedName: maskName(u.name) },
    items: db.patients.filter((p) => p.ownerUserId === u.id).map((p) => deskPatient(p)), nextCursor: null };
});
route('POST /desk/bookings', (c) => {
  need(c, DESK);
  const b = c.body ?? {}; const h = hid(c);
  v(/^\+?[1-9]\d{9,14}$/.test(String(b.phone ?? '')), 'Phone number must be in international format, e.g. +919876543210', 'phone');
  v(typeof b.name === 'string' && b.name.trim().length >= 1, 'Patient name is required', 'name');
  const prov = db.providers.find((p) => p.id === b.providerId);
  if (!prov) throw err(404, 'not_found', 'Provider not found');
  if (prov.hospitalId !== h) throw outOfScope();
  const phone = e164(b.phone);
  let cust = db.users.find((u) => u.phone === phone);
  if (cust && cust.role !== 'customer') throw err(409, 'not_a_customer', 'That phone belongs to a staff account');
  const createdNow = !cust;
  if (!cust) { cust = { id: nextId(db, 'cu'), name: b.name, role: 'customer', phone, status: 'active', createdAt: iso() }; db.users.push(cust); }
  let patient = b.patientId ? db.patients.find((p) => p.id === b.patientId && p.ownerUserId === cust!.id)
    : db.patients.find((p) => p.ownerUserId === cust!.id && p.name.toLowerCase() === String(b.name).toLowerCase());
  if (b.patientId && !patient) throw err(404, 'not_found', 'Patient not found');
  if (!createdNow) {
    const vis = visibility(h, cust.id);
    if (!(vis.all || (patient && vis.bookedHere.has(patient.id)))) throw err(403, 'consent_required', 'Ask the customer for a code (POST /desk/patients/consent) to book a new or unlisted family member');
  }
  if (!patient) {
    const hasSelf = db.patients.some((p) => p.ownerUserId === cust!.id && p.relation === 'self');
    patient = { id: nextId(db, 'pt'), ownerUserId: cust.id, name: b.name, phone, gender: b.gender, relation: hasSelf ? 'other' : 'self' };
    db.patients.push(patient);
  }
  if (b.extraToken && b.startsAt) throw err(400, 'validation_error', 'Send either startsAt or extraToken, not both', 'extraToken');
  const day = b.extraToken ? todayYmd() : b.startsAt ? ymd(b.startsAt) : todayYmd();
  let slot: { startsAt: string; endsAt: string } | undefined;
  if (b.extraToken) {
    // Extra token: today only, for a doctor with clinic hours today; seen after the booked patients.
    const wd = istWeekday(istToUtc(day, '12:00'));
    const blocks = db.schedules.filter((x) => x.providerId === prov.id && x.weekday === wd && x.mode === 'clinic');
    if (!blocks.length) throw err(422, 'not_on_duty', 'This doctor has no clinic hours today');
    const lastEnd = blocks.map((x) => istToUtc(day, x.end)).sort().pop()!;
    const start = new Date(Math.max(Date.now(), new Date(lastEnd).getTime()));
    slot = { startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 15 * 60000).toISOString() };
  } else {
    const free = slotsFor(prov.id, day, 'clinic').filter((s) => s.available);
    slot = b.startsAt ? free.find((s) => s.startsAt === b.startsAt) : free[0];
    if (!slot) throw b.startsAt ? err(409, 'slot_full', 'That slot is full. Pick another.', 'startsAt') : err(422, 'no_slot_today', 'No free clinic slot left today for this doctor');
  }
  const lastDone = db.bookings.filter((x) => x.patient.id === patient!.id && x.providerId === prov.id && x.status === 'completed').sort((a, z) => z.startsAt.localeCompare(a.startsAt))[0];
  const followUp = !!lastDone && (new Date(slot.startsAt).getTime() - new Date(lastDone.startsAt).getTime()) / 86400000 <= prov.freeFollowUpDays;
  const payMode: T.PayMode = b.payMode ?? 'at_clinic';
  const q = quote(prov.clinicFeePaise, { payMode, freeFollowUp: followUp });
  const type = prov.kind === 'dietitian' ? 'diet' : 'doctor';
  const tok = Math.max(0, ...db.bookings.filter((x) => x.providerId === prov.id && onDay(x, day)).map((x) => x.tokenNo ?? 0)) + 1;
  const bk: T.Booking = {
    id: nextId(db, 'bk'), code: CODE_PREFIX[type] + String(++db.seq[type]!), type, mode: 'clinic', status: payMode === 'online' && q.totalPaise > 0 ? 'pending_payment' : 'confirmed',
    patient: { id: patient.id, name: patient.name, phone, gender: patient.gender, age: patient.age, relation: patient.relation }, customerId: cust.id, hospitalId: h,
    hospitalName: db.hospitals.find((x) => x.id === h)!.name, providerId: prov.id, providerName: prov.name, labTestIds: [], startsAt: slot.startsAt, endsAt: slot.endsAt,
    payMode, paid: false, paymentMethod: null, ...q, reason: b.notes ?? 'Walk-in', tokenNo: tok, followUpOfId: followUp ? lastDone!.id : null, createdAt: iso(),
  };
  db.bookings.push(bk);
  db.events.push({ id: nextId(db, 'ev'), bookingId: bk.id, from: null, to: bk.status, actorUserId: user(c).id, actorName: user(c).name, actorRole: user(c).role, reason: b.extraToken ? 'Walk-in · extra token' : 'Walk-in', at: iso() });
  return { booking: wb(bk, user(c).role), payment: null, customerCreated: createdNow };
});
const custPhone = (b: T.Booking) => db.users.find((u) => u.id === b.customerId)?.phone ?? null;
route('GET /desk/calendar', (c): W.WDeskCalendar => {
  need(c, DESK); const h = hid(c);
  const from = c.query.from || todayYmd(); const to = c.query.to || from;
  v(/^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to) && from <= to, 'Use from ≤ to as YYYY-MM-DD', 'from');
  const r0 = dayRange(from).from; const r1 = dayRange(to).to;
  v((r1.getTime() - r0.getTime()) / 86400000 <= 31, 'At most 31 days', 'to');
  if (c.query.providerId) ownProvider(c, c.query.providerId);
  const list = db.bookings.filter((b) => b.hospitalId === h && !!b.providerId && (!c.query.providerId || b.providerId === c.query.providerId)
    && new Date(b.startsAt) >= r0 && new Date(b.startsAt) <= r1 && !['payment_failed', 'pending_payment'].includes(b.status))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const provs = db.providers.filter((p) => p.hospitalId === h && p.status !== 'inactive' && (!c.query.providerId || p.id === c.query.providerId));
  return { from, to, items: list.map((b) => wb(b, user(c).role, { customerPhone: custPhone(b) })), schedules: provs.map((p) => ({ providerId: p.id, week: db.schedules.filter((x) => x.providerId === p.id).map(scheduleDTO) })), nextCursor: null };
});
route('GET /desk/patients/recent', (c) => {
  need(c, DESK); const h = hid(c);
  const q = (c.query.q ?? '').toLowerCase().replace(/\s/g, '');
  const map = new Map<string, W.WRecentPatient>();
  for (const b of db.bookings.filter((x) => x.hospitalId === h)) {
    const p = db.patients.find((x) => x.id === b.patient.id); if (!p) continue;
    const cur = map.get(p.id) ?? { id: p.id, name: p.name, relation: p.relation ?? 'self', gender: p.gender ?? null, dob: dobFromAge(p.age), customerPhone: custPhone(b), visits: 0, lastVisitAt: null, nextBookingAt: null };
    const past = new Date(b.startsAt) <= now();
    if (['completed', 'report_ready'].includes(b.status)) cur.visits++;
    if (past && (!cur.lastVisitAt || b.startsAt > cur.lastVisitAt) && !['cancelled_by_patient', 'cancelled_by_clinic', 'rescheduled', 'payment_failed'].includes(b.status)) cur.lastVisitAt = b.startsAt;
    if (!past && !TERMINAL.includes(b.status) && (!cur.nextBookingAt || b.startsAt < cur.nextBookingAt)) cur.nextBookingAt = b.startsAt;
    map.set(p.id, cur);
  }
  const list = [...map.values()].filter((p) => !q || p.name.toLowerCase().replace(/\s/g, '').includes(q) || (p.customerPhone ?? '').includes(q.replace(/^\+?91/, '')))
    .sort((a, b) => (b.lastVisitAt ?? '').localeCompare(a.lastVisitAt ?? '') || a.name.localeCompare(b.name));
  return page(list, c.query);
});
route('GET /desk/billing', (c): W.WDeskBilling => {
  need(c, DESK); const h = hid(c); const date = c.query.date || todayYmd();
  const list = db.bookings.filter((b) => b.hospitalId === h && b.type !== 'lab' && onDay(b, date) && !['payment_failed', 'pending_payment', 'rescheduled', 'cancelled_by_patient', 'cancelled_by_clinic'].includes(b.status))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const totals = { collectedPaise: 0, cashPaise: 0, upiPaise: 0, cardPaise: 0, pendingPaise: 0, onlinePaise: 0 };
  const items = list.map((b) => {
    const pay = db.payments.find((p) => p.bookingId === b.id && p.gateway === 'cash' && p.status === 'captured');
    const method = b.payMode === 'at_clinic' && b.paid ? ((['cash', 'upi', 'card'].includes(pay?.method ?? '') ? pay!.method : 'cash') as 'cash' | 'upi' | 'card') : null;
    if (b.payMode === 'online') totals.onlinePaise += b.paid ? b.totalPaise : 0;
    else if (b.paid) { totals.collectedPaise += b.totalPaise; totals[`${method!}Paise` as 'cashPaise'] += b.totalPaise; }
    else if (b.status !== 'no_show') totals.pendingPaise += b.totalPaise;
    return { bookingId: b.id, code: b.code, patientName: b.patient.name, providerName: b.providerName ?? null, startsAt: b.startsAt, status: b.status, totalPaise: b.totalPaise, payMode: b.payMode, paid: b.paid, method, collectedAt: pay?.capturedAt ?? null };
  });
  return { date, totals, items, nextCursor: null };
});
route('POST /desk/bookings/:id/check-in', (c) => {
  need(c, [...DESK, 'lab_staff']);
  const b = findBooking(c, c.params.id!);
  const collect = b.payMode === 'at_clinic' && !!c.body?.paidAtClinic && !b.paid && b.totalPaise > 0;
  const method: string = c.body?.method ?? 'cash';
  if (!['cash', 'upi', 'card'].includes(method)) throw err(400, 'validation_error', 'method must be cash, upi or card', 'method');
  transition(b, 'checked_in', actorOf(c), collect ? 'checked in, paid at clinic' : 'checked in');
  if (collect) {
    b.paid = true; b.paymentMethod = method;
    db.payments.push({ id: nextId(db, 'pay'), bookingId: b.id, gateway: 'cash', orderId: `desk_${b.code}`, status: 'captured', amountPaise: b.totalPaise, method, capturedAt: iso() });
  }
  return { booking: wb(b, user(c).role) };
});
route('POST /desk/bookings/:id/no-show', (c) => { need(c, DESK); return { booking: wb(transition(findBooking(c, c.params.id!), 'no_show', actorOf(c), c.body?.reason ?? 'did not arrive'), user(c).role) }; });
route('POST /desk/bookings/:id/send-in', (c) => { need(c, DESK); return { booking: wb(transition(findBooking(c, c.params.id!), 'with_doctor', actorOf(c), 'sent in by desk'), user(c).role) }; });
route('POST /desk/bookings/:id/reschedule', (c) => {
  need(c, DESK);
  const old = findBooking(c, c.params.id!);
  const s = c.body?.startsAt;
  v(s, 'Pick a new slot', 'startsAt');
  const slot = slotsFor(old.providerId!, ymd(s), old.mode === 'video' ? 'video' : 'clinic').find((x) => x.startsAt === s && x.available);
  if (!slot) throw err(409, 'slot_full', 'That slot is no longer free', 'startsAt');
  transition(old, 'rescheduled', actorOf(c), `Moved to ${s}`);
  const nb: T.Booking = { ...old, id: nextId(db, 'bk'), code: old.code + 'R', status: 'confirmed', startsAt: slot.startsAt, endsAt: slot.endsAt, rescheduledFromId: old.id, checkedInAt: null, tokenNo: null, createdAt: iso() };
  db.bookings.push(nb);
  for (const p of db.payments.filter((p) => p.bookingId === old.id)) db.payments.push({ ...p, id: nextId(db, 'pay'), bookingId: nb.id });
  return { booking: wb(nb, user(c).role) };
});

// ---------------------------------------------------------------- doctor
const DOC: Role[] = ['doctor', 'dietitian'];
const myProvider = (c: Ctx) => { const p = db.providers.find((x) => x.userId === user(c).id); if (!p) throw err(403, 'forbidden', 'No provider profile is linked to this login'); return p; };
const myBooking = (c: Ctx, id: string) => { const b = db.bookings.find((x) => x.id === id); if (!b || b.providerId !== myProvider(c).id) throw err(404, 'not_found', 'Booking not found'); return b; };
const hasGrant = (patientId: string, providerId: string) => db.grants.some((g) => g.patientId === patientId && g.providerId === providerId && (!g.expiresAt || new Date(g.expiresAt) > now()));
route('GET /doctor/me', (c) => { need(c, DOC); return providerDTO(myProvider(c)); });
route('GET /doctor/queue', (c): W.WQueue => {
  need(c, DOC); const p = myProvider(c); const date = c.query.date || todayYmd();
  const rows = db.bookings.filter((b) => b.providerId === p.id && onDay(b, date) && !['payment_failed', 'rescheduled', 'pending_payment'].includes(b.status)).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  return { date, counts: {}, items: rows.map((b) => wb(b, user(c).role, { canSeeHistory: hasGrant(b.patient.id, p.id), patientGender: b.patient.gender ?? null, patientDob: dobFromAge(b.patient.age) })), nextCursor: null };
});
route('POST /doctor/bookings/:id/start', (c) => { need(c, DOC); const b = myBooking(c, c.params.id!); return { booking: wb(transition(b, b.mode === 'video' ? 'in_call' : 'with_doctor', actorOf(c), 'consult started'), user(c).role) }; });
route('POST /doctor/bookings/:id/complete', (c) => { need(c, DOC); return { booking: wb(transition(myBooking(c, c.params.id!), 'completed', actorOf(c), 'consult completed'), user(c).role) }; });
route('GET /bookings/:id/video-token', (c) => { need(c, DOC); const b = myBooking(c, c.params.id!); if (b.mode !== 'video') throw err(422, 'not_video', 'Not a video booking'); return { roomId: b.videoRoomId ?? `room_${b.id}`, token: `mock-video-token.${b.id}` }; });
route('GET /doctor/patients/:pid/history', (c): W.WHistory => {
  need(c, DOC); const p = myProvider(c);
  if (!hasGrant(c.params.pid!, p.id)) throw err(403, 'no_share_grant', 'The patient has not shared their records with you');
  const pt = db.patients.find((x) => x.id === c.params.pid)!;
  return {
    patient: { id: pt.id, name: pt.name, gender: pt.gender ?? null, dob: dobFromAge(pt.age), bloodGroup: null },
    visits: db.bookings.filter((b) => b.patient.id === pt.id && b.providerId === p.id && b.status === 'completed').sort((a, b) => b.startsAt.localeCompare(a.startsAt)).slice(0, 20).map((b) => ({ id: b.id, code: b.code, startsAt: b.startsAt, mode: b.mode })),
    prescriptions: db.prescriptions.filter((x) => x.patientId === pt.id).sort((a, b) => b.signedAt.localeCompare(a.signedAt)).slice(0, 20)
      .map((r) => ({ id: r.id, diagnosis: r.diagnosis, medicines: r.medicines, provider: db.providers.find((x) => x.id === r.providerId)?.name ?? '', signedAt: r.signedAt })),
    labReports: db.reports.filter((x) => x.patientId === pt.id && x.status === 'ready').slice(0, 20)
      .map((l) => ({ id: l.id, bookingCode: db.bookings.find((b) => b.id === l.bookingId)?.code ?? '', summary: { inRange: l.summary.inRange, flagged: l.summary.flagged.length, flaggedTests: l.summary.flagged.map((f) => f.name) }, releasedAt: l.releasedAt ?? null })),
    dietPlans: db.dietPlans.filter((x) => x.patientId === pt.id).map((d) => ({ id: d.id, goals: d.goals, createdAt: iso() })),
  };
});
route('POST /doctor/bookings/:id/prescription', (c) => {
  need(c, ['doctor']); const b = myBooking(c, c.params.id!);
  if (b.type !== 'doctor') throw err(422, 'wrong_type', 'Prescriptions are for doctor consults');
  if (!['with_doctor', 'in_call', 'completed'].includes(b.status)) throw err(422, 'not_in_consult', 'Write the prescription during or after the consult');
  if (db.prescriptions.some((x) => x.bookingId === b.id)) throw err(409, 'already_written', 'A prescription already exists for this booking');
  const body = c.body ?? {};
  v(typeof body.diagnosis === 'string' && body.diagnosis.trim(), 'Diagnosis is required', 'diagnosis');
  (body.medicines ?? []).forEach((m: T.Medicine, i: number) => v(m.name && Number.isInteger(m.days) && m.days >= 0, `Medicine ${i + 1} is incomplete`, `medicines.${i}`));
  const rx: T.Prescription = { diagnosis: body.diagnosis, medicines: body.medicines ?? [], advice: body.advice ?? '', tests: body.tests ?? [], followUpInDays: body.followUpInDays ?? null, id: nextId(db, 'rx'), bookingId: b.id, providerId: b.providerId!, patientId: b.patient.id, signedAt: iso() };
  db.prescriptions.push(rx);
  return { id: rx.id, bookingId: b.id, signedAt: rx.signedAt };
});
route('POST /doctor/bookings/:id/diet-plan', (c) => {
  need(c, ['dietitian']); const b = myBooking(c, c.params.id!);
  if (b.type !== 'diet') throw err(422, 'wrong_type', 'Diet plans are for dietitian calls');
  if (!['with_doctor', 'in_call', 'completed'].includes(b.status)) throw err(422, 'not_in_consult', 'Write the plan during or after the call');
  if (db.dietPlans.some((x) => x.bookingId === b.id)) throw err(409, 'already_written', 'A diet plan already exists for this booking');
  v(typeof c.body?.goals === 'string' && c.body.goals.trim(), 'Goals are required', 'goals');
  v(c.body.weekPlan && typeof c.body.weekPlan === 'object' && !Array.isArray(c.body.weekPlan), 'weekPlan must be an object of day → meals', 'weekPlan');
  for (const id of c.body.videoIds ?? []) if (!DIET_VIDEOS.some((x) => x.id === id)) throw err(422, 'unknown_video', 'Unknown diet video');
  const weekPlan = Object.entries(c.body.weekPlan as Record<string, { meal: string; items: string[] }[]>).map(([day, meals]) => ({ day, meals: meals.map((m) => ({ slot: m.meal, items: m.items.join(', ') })) }));
  const d: T.DietPlan = { goals: c.body.goals, weekPlan, videoIds: c.body.videoIds ?? [], id: nextId(db, 'dp'), bookingId: b.id, providerId: b.providerId!, patientId: b.patient.id };
  db.dietPlans.push(d);
  return { id: d.id, bookingId: b.id };
});
route('POST /doctor/leave', (c) => { need(c, DOC); return addLeave(c, myProvider(c).id, c.body, ['1', 'true'].includes(c.query.apply ?? '')); });

// ---------------------------------------------------------------- lab
const LAB: Role[] = ['lab_staff', 'hospital_admin'];
function labBooking(c: Ctx, id: string) {
  const b = db.bookings.find((x) => x.id === id);
  if (!b || b.type !== 'lab') throw err(404, 'not_found', 'Booking not found');
  if (b.hospitalId !== user(c).hospitalId) throw outOfScope();
  if (user(c).role === 'collector' && b.collectorUserId !== user(c).id) throw err(403, 'forbidden', 'This visit is assigned to another collector');
  return b;
}
const labExtra = (b: T.Booking): Partial<W.WBooking> => ({ collector: b.collectorUserId ? { id: b.collectorUserId, name: b.collectorName ?? '' } : null, address: wAddr(b) });
route('GET /lab/bookings', (c) => {
  need(c, LAB);
  let list = db.bookings.filter((b) => b.hospitalId === hid(c) && b.type === 'lab');
  list = c.query.status ? list.filter((b) => b.status === c.query.status) : list.filter((b) => !['payment_failed', 'rescheduled'].includes(b.status));
  if (c.query.date) list = list.filter((b) => onDay(b, c.query.date!));
  list.sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id));
  return page(list.map((b) => wb(b, user(c).role, labExtra(b))), c.query);
});
route('GET /lab/collectors', (c) => { need(c, LAB); return { items: db.users.filter((u) => u.hospitalId === hid(c) && u.role === 'collector' && u.status === 'active').map((u) => ({ id: u.id, name: u.name, phone: u.phone ?? null })), nextCursor: null }; });
route('POST /lab/bookings/:id/assign', (c) => {
  need(c, LAB); const b = labBooking(c, c.params.id!);
  const col = db.users.find((u) => u.id === c.body?.collectorUserId);
  if (!col || col.role !== 'collector' || col.status !== 'active') throw err(400, 'not_a_collector', 'Pick an active collector', 'collectorUserId');
  if (col.hospitalId !== b.hospitalId) throw outOfScope();
  transition(b, 'collector_assigned', actorOf(c), `assigned to ${col.name}`);
  b.collectorUserId = col.id; b.collectorName = col.name;
  return { booking: wb(b, user(c).role) };
});
route('POST /lab/bookings/:id/status', (c) => {
  need(c, [...LAB, 'collector']); const b = labBooking(c, c.params.id!);
  if (c.body?.to === 'report_ready') throw err(422, 'upload_report', 'Upload the report to mark it ready');
  return { booking: wb(transition(b, c.body?.to, actorOf(c), c.body?.reason), user(c).role) };
});
route('POST /lab/bookings/:id/report', (c) => {
  need(c, ['lab_staff']); const b = labBooking(c, c.params.id!);
  const fd = c.body as FormData;
  const file = fd?.get?.('file') as File | null;
  let summary: { inRange: number; flagged: number; flaggedTests?: string[]; notes?: string };
  try { summary = JSON.parse(String(fd?.get?.('summary'))); } catch { throw err(400, 'validation_error', 'summary must be JSON', 'summary'); }
  if (!(Number.isInteger(summary?.inRange) && summary.inRange >= 0 && Number.isInteger(summary.flagged) && summary.flagged >= 0)) throw err(400, 'validation_error', 'summary needs inRange and flagged counts', 'summary');
  if (!file || !file.size) throw err(400, 'empty_file', 'The report file is empty', 'file');
  if (b.status !== 'processing' && b.status !== 'sample_collected') throw err(422, 'not_processing', 'The sample must be collected and processing');
  if (b.status === 'sample_collected') transition(b, 'processing', actorOf(c), 'report uploaded');
  db.events.push({ id: nextId(db, 'ev'), bookingId: b.id, from: b.status, to: 'report_ready', actorUserId: user(c).id, actorRole: user(c).role, reason: 'report uploaded', at: iso() });
  b.status = 'report_ready';
  const r: T.LabReport = { id: nextId(db, 'rp'), bookingId: b.id, patientId: b.patient.id, fileKey: `lab_report/${b.hospitalId}/${b.id}.pdf`, status: 'ready', releasedAt: iso(),
    summary: { inRange: summary.inRange, flagged: (summary.flaggedTests ?? []).map((n) => ({ name: n, value: '', range: '' })) } };
  db.reports.push(r);
  return { booking: wb(b, user(c).role), report: { id: r.id, status: r.status, summary } };
});
route('GET /lab/collector/today', (c) => {
  need(c, ['collector']);
  const rows = db.bookings.filter((b) => b.collectorUserId === user(c).id && onDay(b, todayYmd()) && ['collector_assigned', 'collector_on_way', 'collector_arrived', 'sample_collected'].includes(b.status)).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  return { items: rows.map((b) => wb(b, user(c).role, { customerPhone: db.users.find((u) => u.id === b.customerId)?.phone ?? null, address: wAddr(b),
    fastingHours: Math.max(0, ...b.labTestIds.map((i) => db.labTests.find((t) => t.id === i)?.fastingHours ?? 0)) })), nextCursor: null };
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
      if (r.auth && (!u || u.status !== 'active')) throw err(401, 'unauthorized', 'Sign in required');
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
