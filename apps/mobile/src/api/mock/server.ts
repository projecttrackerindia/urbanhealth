// In-memory fake backend that follows docs/CONTRACT.md §3–§7 and the shared state machine.
// Every booking status change goes through `transition()`, which asks `canTransition()` from
// @uh/shared exactly like the real API does. Money comes from shared `quote()` / `refundFor()`.
import { CODE_PREFIX, DEFAULTS, STATUS_LABEL, TERMINAL, canTransition, quote, refundFor, rupees, type BookingStatus, type Role } from '@uh/shared';
import { buildQueryString, type Transport, type TransportRequest, type TransportResponse } from '../client';
import type * as T from '../types';
import { addDaysKey, fromIst, istDateKey, istParts, weekdayOfKey, fmtDay, fmtTime } from '../../lib/time';
import * as S from './seed';

type Ctx = { req: TransportRequest; params: Record<string, string>; query: Record<string, string>; body: any; userId: string | null; now: Date };
type Handler = (c: Ctx) => unknown;
class HttpError extends Error {
  constructor(public status: number, public code: string, message: string, public extra: Record<string, unknown> = {}) { super(message); }
}
const fail = (status: number, code: string, message: string, extra: Record<string, unknown> = {}): never => { throw new HttpError(status, code, message, extra); };

export type MockOptions = { now?: () => Date; latencyMs?: number; accessTtlSec?: number; simulate?: boolean; seed?: boolean };
export const TEST_OTP = '123456';
/** Numbers ending in 0000 make WhatsApp sending fail (to exercise the email fallback). */
export const WA_FAIL_SUFFIX = '0000';

let idSeq = 0;
const newId = (p: string) => `${p}_${Date.now().toString(36)}${(++idSeq).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function createMockServer(opts: MockOptions = {}) {
  const now = opts.now ?? (() => new Date());
  const accessTtlMs = (opts.accessTtlSec ?? 15 * 60) * 1000;
  const t0 = now();
  const at = (offsetMin: number) => new Date(t0.getTime() + offsetMin * 60_000).toISOString();
  /** Seeded visits land on real slot boundaries: labs on the hour, a call starting soon on 5 min, others on 30 min. */
  const slotAt = (offsetMin: number, type: string) => {
    const ms = t0.getTime() + offsetMin * 60_000;
    const step = (type === 'lab' ? 60 : Math.abs(offsetMin) < 60 ? 5 : 30) * 60_000;
    const snapped = type === 'lab' ? Math.floor(ms / step) * step : Math.abs(offsetMin) < 60 ? Math.ceil(ms / step) * step : Math.round(ms / step) * step;
    return new Date(snapped).toISOString();
  };

  // ── Tables ────────────────────────────────────────────────────────
  const db = {
    users: S.seedUsers.map((u) => ({ ...u })),
    patients: S.seedPatients.map((p) => ({ ...p })),
    addresses: S.seedAddresses.map((a) => ({ ...a })),
    consents: new Map<string, T.Consents>([[S.seedUserId, { shareReports: true, whatsappUpdates: true }]]),
    dietPrefs: new Map<string, T.DietPreference | null>(Object.entries(S.seedDietPreference)),
    bookings: [] as S.MockBooking[],
    events: [] as S.MockEvent[],
    payments: [] as S.MockPayment[],
    refunds: [] as S.MockRefund[],
    prescriptions: [] as S.MockPrescription[],
    reports: [] as S.MockLabReport[],
    notifications: [] as (T.AppNotification & { userId: string })[],
    devices: [] as { userId: string; expoToken: string }[],
    threads: [] as (T.SupportThread & { userId: string })[],
    challenges: new Map<string, { target: string; channel: T.OtpChannel; attempts: number; expiresAt: number; consumed: boolean; sentAt: number }>(),
    sends: [] as { target: string; at: number }[],
    access: new Map<string, { userId: string; exp: number }>(),
    refresh: new Map<string, string>(),
    idempotency: new Map<string, TransportResponse>(),
  };
  const counters = { doctor: 4520, lab: 211, diet: 89 };

  if (opts.seed !== false) {
    for (const s of S.seedBookingSpecs) {
      const prov = s.providerId ? S.providers.find((p) => p.id === s.providerId)! : null;
      const tests = (s.labTestIds ?? []).map((id) => S.labTests.find((t) => t.id === id)!);
      const fee = prov ? ((s.mode === 'video' ? prov.videoFeePaise : prov.clinicFeePaise) ?? 0) : tests.reduce((a, t) => a + t.pricePaise, 0);
      const payMode = s.payMode ?? 'online';
      const q = quote(fee, { payMode });
      const b: S.MockBooking = {
        id: s.id, code: s.code, type: s.type, mode: s.mode, status: s.status, customerId: S.seedUserId, patientId: s.patientId, hospitalId: s.hospitalId,
        providerId: s.providerId ?? null, labTestIds: s.labTestIds ?? [], startsAt: slotAt(s.startsInMin, s.type), endsAt: new Date(new Date(slotAt(s.startsInMin, s.type)).getTime() + s.durationMin * 60_000).toISOString(),
        addressId: s.addressId ?? null, payMode, feePaise: q.feePaise, platformFeePaise: q.platformFeePaise, discountPaise: 0, totalPaise: q.totalPaise,
        notes: null, cancelReason: s.cancelReason ?? null, cancelledBy: s.cancelledBy ?? null, followUpOfId: null, rescheduledFromId: null, rescheduledToId: null,
        rescheduleCount: 0, tokenNo: s.tokenNo ?? null, videoRoomId: s.mode === 'video' ? `room_${s.id}` : null,
        collectorName: s.collector?.name ?? null, collectorPhone: s.collector?.phone ?? null, collectorEtaMin: s.collector?.eta ?? null,
        createdAt: at(Math.min(s.startsInMin, 0) - 3 * 24 * 60), reviewed: false,
      };
      db.bookings.push(b);
      let prev: BookingStatus | null = null;
      s.history.forEach((st, i) => {
        db.events.push({ id: newId('ev'), bookingId: b.id, from: prev, to: st, actorRole: i === 0 ? 'customer' : 'system', reason: null,
          at: at(Math.min(s.startsInMin, 0) - (s.history.length - i) * 40) });
        prev = st;
      });
      if (payMode === 'online') {
        const pay: S.MockPayment = { id: newId('pay'), bookingId: b.id, orderId: `order_${b.code}`, paymentId: `pay_${b.code}`, status: 'captured', amountPaise: b.totalPaise, method: 'upi', capturedAt: b.createdAt };
        db.payments.push(pay);
        if (s.status === 'cancelled_by_clinic') {
          const r = refundFor(b, new Date(b.startsAt), new Date(b.startsAt), 'clinic');
          pay.status = 'refunded';
          db.refunds.push({ id: newId('rf'), paymentId: pay.id, bookingId: b.id, amountPaise: r.refundPaise, reason: 'clinic_cancel_full', status: 'processed', utr: 'UTR4471882031', createdAt: at(-2 * 24 * 60) });
        }
      }
    }
    for (const p of S.seedPrescriptions) db.prescriptions.push({ id: p.id, bookingId: p.bookingId, diagnosis: p.diagnosis, medicines: p.medicines, advice: p.advice, tests: p.tests, followUpInDays: p.followUpInDays, signedAt: at(p.offsetMin) });
    for (const r of S.seedReports) db.reports.push({ id: r.id, bookingId: r.bookingId, patientId: r.patientId, status: r.status, summary: r.summary, releasedAt: r.offsetMin === null ? null : at(r.offsetMin), sharedWith: r.sharedWith });
    for (const n of S.seedNotifications) db.notifications.push({ id: n.id, userId: S.seedUserId, kind: n.kind, title: n.title, body: n.body, data: n.data, sentAt: at(n.offsetMin), readAt: n.read ? at(n.offsetMin + 1) : null });
  }

  // ── Helpers ───────────────────────────────────────────────────────
  const hospital = (id: string) => S.hospitals.find((h) => h.id === id) ?? fail(404, 'not_found', 'Hospital not found');
  const provider = (id: string) => S.providers.find((p) => p.id === id) ?? fail(404, 'not_found', 'Doctor not found');
  const userOf = (c: Ctx) => db.users.find((u) => u.id === c.userId) ?? fail(401, 'unauthorized', 'Sign in again');
  const ownBooking = (c: Ctx, id: string) => {
    const b = db.bookings.find((x) => x.id === id);
    if (!b || b.customerId !== c.userId) fail(404, 'not_found', 'Booking not found');
    return b!;
  };
  const hospitalSummary = (id: string): T.HospitalSummary => {
    const { commissionBps: _c, lat: _a, lng: _b, branch: _d, ...h } = hospital(id);
    return h;
  };
  const specialtyNames = (ids: string[]) => ids.map((id) => S.specialties.find((s) => s.id === id)?.name ?? id);
  const notify = (userId: string, kind: T.NotificationKind, title: string, body: string, data: T.AppNotification['data']) =>
    db.notifications.unshift({ id: newId('nt'), userId, kind, title, body, data, sentAt: now().toISOString(), readAt: null });

  function bookedCount(providerOrHospital: string, startsAt: string, isLab: boolean) {
    return db.bookings.filter((b) => (isLab ? b.hospitalId === providerOrHospital && b.type === 'lab' : b.providerId === providerOrHospital) && b.startsAt === startsAt &&
      !['cancelled_by_patient', 'cancelled_by_clinic', 'payment_failed', 'rescheduled'].includes(b.status)).length;
  }
  // Deterministic "already taken by other patients" so the grid looks real.
  const takenByOthers = (key: string) => [...key].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7) % 5 === 0;

  function providerSlots(p: S.MockProvider, dateKey: string, mode: 'clinic' | 'video'): T.Slot[] {
    if (p.status !== 'active') return [];
    const wd = weekdayOfKey(dateKey);
    const out: T.Slot[] = [];
    for (const s of p.schedules.filter((x) => x.mode === mode && x.weekdays.includes(wd))) {
      for (let t = fromIst(dateKey, s.start).getTime(); t < fromIst(dateKey, s.end).getTime(); t += s.slotMinutes * 60_000) {
        const startsAt = new Date(t).toISOString();
        const available = t > now().getTime() + 15 * 60_000 && bookedCount(p.id, startsAt, false) < 1 && !takenByOthers(p.id + startsAt);
        out.push({ startsAt, endsAt: new Date(t + s.slotMinutes * 60_000).toISOString(), available });
      }
    }
    return out.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  }
  function labSlots(test: T.LabTest, dateKey: string, mode: 'home' | 'lab_visit'): T.Slot[] {
    const [from, to] = mode === 'home' ? [6, 11] : [7, 18];
    const out: T.Slot[] = [];
    for (let h = from; h < to; h++) {
      const t = fromIst(dateKey, `${String(h).padStart(2, '0')}:00`).getTime();
      const startsAt = new Date(t).toISOString();
      const available = t > now().getTime() + 60 * 60_000 && bookedCount(test.hospitalId, startsAt, true) < 3;
      out.push({ startsAt, endsAt: new Date(t + 3_600_000).toISOString(), available });
    }
    return out;
  }
  function nextSlot(p: S.MockProvider): T.ProviderSummary['nextSlot'] {
    const today = istDateKey(now());
    for (let i = 0; i < 7; i++) {
      const key = addDaysKey(today, i);
      const cands = (['clinic', 'video'] as const).filter((m) => (m === 'clinic' ? p.clinicFeePaise : p.videoFeePaise) !== null)
        .flatMap((m) => providerSlots(p, key, m).filter((s) => s.available).map((s) => ({ startsAt: s.startsAt, mode: m })));
      cands.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
      if (cands[0]) return cands[0];
    }
    return null;
  }
  function providerSummary(p: S.MockProvider): T.ProviderSummary {
    return {
      id: p.id, kind: p.kind, name: p.name, qualification: p.qualification, experienceYears: p.experienceYears, gender: p.gender, languages: p.languages,
      specialties: specialtyNames(p.specialtyIds), photoUrl: null, clinicFeePaise: p.clinicFeePaise, videoFeePaise: p.videoFeePaise,
      ratingAvg: p.ratingAvg, ratingCount: p.ratingCount, hospital: hospitalSummary(p.hospitalId), nextSlot: nextSlot(p),
    };
  }

  /** The one place booking status changes. Mirrors the API's transition(). */
  function transition(b: S.MockBooking, to: BookingStatus, role: Role, reason: string | null = null) {
    const check = canTransition(b.type, b.mode, b.status, to, role);
    if (!check.ok) fail(check.code === 'forbidden' ? 403 : 409, check.code, `Can't move booking from ${b.status} to ${to}`);
    db.events.push({ id: newId('ev'), bookingId: b.id, from: b.status, to, actorRole: role, reason, at: now().toISOString() });
    b.status = to;
    return b;
  }

  function bookingTitle(b: S.MockBooking) {
    if (b.providerId) return provider(b.providerId).name;
    return b.labTestIds.map((id) => S.labTests.find((t) => t.id === id)?.name ?? id).join(', ');
  }
  function patientMini(id: string) {
    const p = db.patients.find((x) => x.id === id)!;
    return { id: p.id, name: p.name, relation: p.relation };
  }
  function summary(b: S.MockBooking): T.BookingSummary {
    const p = b.providerId ? provider(b.providerId) : null;
    const tests = b.labTestIds.map((id) => S.labTests.find((t) => t.id === id)!);
    return {
      id: b.id, code: b.code, type: b.type, mode: b.mode, status: b.status, startsAt: b.startsAt, endsAt: b.endsAt,
      title: bookingTitle(b),
      subtitle: p ? `${p.kind === 'dietitian' ? 'Dietitian' : specialtyNames(p.specialtyIds)[0]} · ${hospital(b.hospitalId).name}` : `${hospital(b.hospitalId).name}`,
      patient: patientMini(b.patientId),
      fastingHours: tests.length ? Math.max(...tests.map((t) => t.fastingHours)) : null,
      hasPrescription: db.prescriptions.some((r) => r.bookingId === b.id),
      hasReport: db.reports.some((r) => r.bookingId === b.id && r.status === 'ready'),
    };
  }
  function detail(b: S.MockBooking): T.Booking {
    const pay = db.payments.find((p) => p.bookingId === b.id) ?? null;
    const ref = db.refunds.find((r) => r.bookingId === b.id) ?? null;
    const h = hospital(b.hospitalId);
    const queuePosition = b.type === 'doctor' && b.mode === 'clinic' && b.status === 'checked_in' && b.tokenNo ? Math.max(1, (b.tokenNo % 4) + 1) : null;
    return {
      ...summary(b),
      hospital: hospitalSummary(b.hospitalId), branch: h.branch, provider: b.providerId ? providerSummary(provider(b.providerId)) : null,
      labTests: b.labTestIds.map((id) => S.labTests.find((t) => t.id === id)!),
      address: b.addressId ? (({ userId: _u, ...a }) => a)(db.addresses.find((a) => a.id === b.addressId)!) : null,
      payMode: b.payMode, feePaise: b.feePaise, platformFeePaise: b.platformFeePaise, discountPaise: b.discountPaise, totalPaise: b.totalPaise,
      notes: b.notes, cancelReason: b.cancelReason, cancelledBy: b.cancelledBy, followUpOfId: b.followUpOfId,
      rescheduledFromId: b.rescheduledFromId, rescheduledToId: b.rescheduledToId, rescheduleCount: b.rescheduleCount,
      tokenNo: b.tokenNo, queuePosition, videoRoomId: b.videoRoomId,
      collector: b.collectorName ? { name: b.collectorName, phone: b.collectorPhone ?? '', etaMin: b.collectorEtaMin, idVerified: true } : null,
      events: db.events.filter((e) => e.bookingId === b.id).map(({ bookingId: _b, ...e }) => e),
      payment: pay ? { id: pay.id, status: pay.status, amountPaise: pay.amountPaise, method: pay.method, capturedAt: pay.capturedAt } : null,
      refund: ref ? { id: ref.id, amountPaise: ref.amountPaise, status: ref.status, utr: ref.utr, createdAt: ref.createdAt } : null,
      prescriptionId: db.prescriptions.find((r) => r.bookingId === b.id)?.id ?? null,
      reportId: db.reports.find((r) => r.bookingId === b.id)?.id ?? null,
      dietPlanId: null, reviewed: b.reviewed, createdAt: b.createdAt,
    };
  }

  function findFollowUp(userId: string, providerId: string | undefined, patientId: string, startsAt: Date) {
    if (!providerId) return null;
    const p = provider(providerId);
    return db.bookings.find((b) => b.customerId === userId && b.providerId === providerId && b.patientId === patientId && b.status === 'completed' &&
      startsAt.getTime() - new Date(b.startsAt).getTime() <= p.freeFollowUpDays * 86_400_000 && startsAt.getTime() > new Date(b.startsAt).getTime()) ?? null;
  }

  function priceAndCheck(c: Ctx, b: T.QuoteReq) {
    if (!db.patients.some((p) => p.id === b.patientId && p.ownerUserId === c.userId)) fail(422, 'validation', 'Choose who this booking is for', { field: 'patientId' });
    const startsAt = new Date(b.startsAt);
    if (isNaN(startsAt.getTime())) fail(422, 'validation', 'Pick a time', { field: 'startsAt' });
    let fee = 0;
    let hospitalId = b.hospitalId ?? '';
    let durationMin = 30;
    if (b.type === 'lab') {
      const tests = (b.labTestIds ?? []).map((id) => S.labTests.find((t) => t.id === id) ?? fail(422, 'validation', 'Unknown test'));
      if (!tests.length) fail(422, 'validation', 'Add at least one test', { field: 'labTestIds' });
      if (b.mode !== 'home' && b.mode !== 'lab_visit') fail(422, 'validation', 'Choose home collection or lab visit');
      if (b.mode === 'home' && tests.some((t) => !t.homeCollection)) fail(422, 'home_not_available', 'One of these tests needs a lab visit');
      fee = tests.reduce((a, t) => a + t.pricePaise, 0);
      hospitalId = tests[0].hospitalId;
      durationMin = 60;
    } else {
      const p = provider(b.providerId ?? '');
      if ((b.type === 'diet') !== (p.kind === 'dietitian')) fail(422, 'validation', 'Wrong booking type for this provider');
      if (b.mode !== 'clinic' && b.mode !== 'video') fail(422, 'validation', 'Choose clinic or video');
      const f = b.mode === 'video' ? p.videoFeePaise : p.clinicFeePaise;
      if (f === null) fail(422, 'mode_not_offered', `${p.name} does not offer ${b.mode} visits`);
      fee = f!;
      hospitalId = p.hospitalId;
      durationMin = b.mode === 'video' ? (p.kind === 'dietitian' ? 30 : 15) : 30;
    }
    if (b.payMode === 'at_clinic' && b.mode !== 'clinic' && b.mode !== 'lab_visit') fail(422, 'validation', 'Pay at clinic is only for visits in person', { field: 'payMode' });
    const fu = b.type === 'lab' ? null : findFollowUp(c.userId!, b.providerId, b.patientId, startsAt);
    const q = quote(fee, { payMode: b.payMode, freeFollowUp: !!fu });
    return { q, hospitalId, durationMin, followUpOfId: fu?.id ?? null, startsAt };
  }

  function assertSlotFree(b: T.QuoteReq, startsAt: Date) {
    if (startsAt.getTime() < now().getTime()) fail(409, 'slot_in_past', 'That time has passed. Pick another slot.');
    const dateKey = istDateKey(startsAt);
    if (b.type === 'lab') {
      const test = S.labTests.find((t) => t.id === b.labTestIds![0])!;
      const slot = labSlots(test, dateKey, b.mode as 'home' | 'lab_visit').find((s) => s.startsAt === startsAt.toISOString());
      if (!slot || !slot.available) fail(409, 'slot_taken', 'That slot was just taken. Pick another one.');
    } else {
      const p = provider(b.providerId!);
      const slot = providerSlots(p, dateKey, b.mode as 'clinic' | 'video').find((s) => s.startsAt === startsAt.toISOString());
      if (!slot || !slot.available) fail(409, 'slot_taken', 'That slot was just taken. Pick another one.');
    }
  }

  // ── Simulation: makes timelines move in mock mode ─────────────────
  function simulate() {
    if (!opts.simulate) return;
    const n = now().getTime();
    for (const b of db.bookings) {
      if (b.status === 'waiting_room') {
        const ev = [...db.events].reverse().find((e) => e.bookingId === b.id && e.to === 'waiting_room');
        if (ev && n - new Date(ev.at).getTime() > 6000) transition(b, 'in_call', b.type === 'diet' ? 'dietitian' : 'doctor');
      }
      if (b.status === 'collector_on_way' && b.collectorEtaMin !== null) {
        const ev = [...db.events].reverse().find((e) => e.bookingId === b.id && e.to === 'collector_on_way');
        const elapsedMin = ev ? (n - Math.max(new Date(ev.at).getTime(), t0.getTime())) / 60_000 : 0;
        b.collectorEtaMin = Math.max(1, Math.round(8 - elapsedMin));
      }
    }
  }

  // ── Routes ────────────────────────────────────────────────────────
  const routes: [string, string, Handler, boolean][] = [];
  const on = (method: string, pattern: string, h: Handler, auth = true) => routes.push([method, pattern, h, auth]);

  // Auth
  on('POST', '/auth/otp/send', (c) => {
    const { target, channel } = c.body as T.OtpSendReq;
    if (channel !== 'whatsapp' && channel !== 'email') fail(422, 'validation', 'Choose WhatsApp or email', { field: 'channel' });
    if (channel === 'whatsapp' && !/^\+91[6-9]\d{9}$/.test(target ?? '')) fail(422, 'validation', 'Enter a valid 10-digit mobile number', { field: 'target' });
    if (channel === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target ?? '')) fail(422, 'validation', 'Enter a valid email address', { field: 'target' });
    const n = now().getTime();
    const recent = db.sends.filter((s) => s.target === target && n - s.at < 3_600_000);
    if (recent.length >= 5) fail(429, 'rate_limited', 'Too many codes sent. Try again in an hour.', { retryAfterSec: 3600 });
    const last = recent[recent.length - 1];
    if (last && n - last.at < 30_000) fail(429, 'resend_too_soon', 'Wait a few seconds before asking for a new code.', { retryAfterSec: Math.ceil((30_000 - (n - last.at)) / 1000) });
    if (channel === 'whatsapp' && target.endsWith(WA_FAIL_SUFFIX)) fail(502, 'channel_failed', "We couldn't reach WhatsApp. Get the code by email instead.");
    db.sends.push({ target, at: n });
    const challengeId = newId('otp');
    db.challenges.set(challengeId, { target, channel, attempts: 0, expiresAt: n + 5 * 60_000, consumed: false, sentAt: n });
    const masked = channel === 'whatsapp' ? `+91 ${target.slice(3, 5)}••• ••${target.slice(-3)}` : target.replace(/^(.)(.*)(@.*)$/, (_m, a, b, d) => a + '•'.repeat(Math.min(6, b.length)) + d);
    return { challengeId, channel, maskedTarget: masked, resendAfterSec: 30, expiresInSec: 300 } satisfies T.OtpSendRes;
  }, false);

  on('POST', '/auth/otp/verify', (c) => {
    const { challengeId, code } = c.body as T.OtpVerifyReq;
    const ch = db.challenges.get(challengeId);
    if (!ch || ch.consumed) fail(404, 'challenge_not_found', 'This code has expired. Ask for a new one.');
    if (now().getTime() > ch!.expiresAt) fail(410, 'otp_expired', 'This code has expired. Ask for a new one.');
    if (ch!.attempts >= 5) fail(429, 'too_many_attempts', 'Too many wrong tries. Ask for a new code.', { attemptsLeft: 0 });
    if (code !== TEST_OTP) {
      ch!.attempts += 1;
      const left = 5 - ch!.attempts;
      if (left <= 0) fail(429, 'too_many_attempts', 'Too many wrong tries. Ask for a new code.', { attemptsLeft: 0 });
      fail(400, 'invalid_code', `That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.`, { attemptsLeft: left });
    }
    ch!.consumed = true;
    let user = db.users.find((u) => (ch!.channel === 'whatsapp' ? u.phone === ch!.target : u.email === ch!.target) && !u.deletedAt);
    const isNew = !user || !user.name;
    if (!user) {
      user = { id: newId('u'), phone: ch!.channel === 'whatsapp' ? ch!.target : null, email: ch!.channel === 'email' ? ch!.target : null, name: null, gender: null, dob: null, city: null, createdAt: now().toISOString() };
      db.users.push(user);
      db.consents.set(user.id, { shareReports: true, whatsappUpdates: true });
    }
    return { ...issueTokens(user.id), user: userDto(user), isNew } satisfies T.OtpVerifyRes;
  }, false);

  function issueTokens(userId: string): T.AuthTokens {
    const access = newId('acc');
    // Mock-only: the refresh token carries the user id so a seeded session survives an app reload.
    const refresh = `ref.${userId}.${newId('r')}`;
    db.access.set(access, { userId, exp: now().getTime() + accessTtlMs });
    db.refresh.set(refresh, userId);
    return { access, refresh };
  }
  const userDto = (u: S.MockUser): T.User => ({ id: u.id, phone: u.phone, email: u.email, name: u.name, role: 'customer', gender: u.gender, dob: u.dob, city: u.city, createdAt: u.createdAt });

  on('POST', '/auth/refresh', (c) => {
    const token = String(c.body?.refresh ?? '');
    let userId = db.refresh.get(token);
    // After a reload the in-memory map is empty: accept a well-formed token for a user that still exists.
    if (!userId && token.startsWith('ref.') && !db.refresh.size) {
      const uid = token.split('.')[1];
      if (db.users.some((u) => u.id === uid && !u.deletedAt)) userId = uid;
    }
    if (!userId) fail(401, 'invalid_refresh', 'Session ended');
    db.refresh.delete(c.body.refresh); // rotated on each use
    return issueTokens(userId!);
  }, false);
  on('POST', '/auth/logout', (c) => { db.refresh.delete(c.body?.refresh); return { ok: true }; });

  // Me
  on('GET', '/me', (c) => userDto(userOf(c)));
  on('PATCH', '/me', (c) => {
    const u = userOf(c);
    const b = c.body as T.MePatch;
    if (b.name !== undefined && (b.name ?? '').trim().length < 2) fail(422, 'validation', 'Enter your full name', { field: 'name' });
    Object.assign(u, b);
    let self = db.patients.find((p) => p.ownerUserId === u.id && p.relation === 'self');
    if (!self && u.name) {
      self = { id: newId('pt'), ownerUserId: u.id, name: u.name, relation: 'self', gender: u.gender ?? 'other', dob: u.dob ?? '1990-01-01', bloodGroup: null };
      db.patients.unshift(self);
    } else if (self) Object.assign(self, { name: u.name ?? self.name, gender: u.gender ?? self.gender, dob: u.dob ?? self.dob });
    return userDto(u);
  });
  on('GET', '/me/consents', (c) => db.consents.get(c.userId!) ?? { shareReports: true, whatsappUpdates: true });
  on('PUT', '/me/consents', (c) => { db.consents.set(c.userId!, { shareReports: !!c.body.shareReports, whatsappUpdates: !!c.body.whatsappUpdates }); return db.consents.get(c.userId!); });
  on('DELETE', '/me', (c) => {
    const u = userOf(c);
    u.deletedAt = now().toISOString();
    for (const [k, v] of db.refresh) if (v === u.id) db.refresh.delete(k);
    return { scheduledFor: new Date(now().getTime() + 30 * 86_400_000).toISOString() } satisfies T.DeleteMeRes;
  });

  // Patients and addresses
  const validPatient = (b: Partial<T.PatientInput>, partial = false) => {
    if ((!partial || b.name !== undefined) && (!b.name || b.name.trim().length < 2)) fail(422, 'validation', 'Enter a name', { field: 'name' });
    if ((!partial || b.dob !== undefined) && !/^\d{4}-\d{2}-\d{2}$/.test(b.dob ?? '')) fail(422, 'validation', 'Enter date of birth', { field: 'dob' });
  };
  on('GET', '/patients', (c) => ({ items: db.patients.filter((p) => p.ownerUserId === c.userId).map(({ ownerUserId: _o, ...p }) => p), nextCursor: null }));
  on('POST', '/patients', (c) => {
    validPatient(c.body);
    if (c.body.relation === 'self') fail(422, 'validation', 'You already have a self profile', { field: 'relation' });
    const p = { ...(c.body as T.PatientInput), id: newId('pt'), ownerUserId: c.userId! };
    db.patients.push(p);
    const { ownerUserId: _o, ...dto } = p;
    return dto;
  });
  on('PATCH', '/patients/:id', (c) => {
    validPatient(c.body, true);
    const p = db.patients.find((x) => x.id === c.params.id && x.ownerUserId === c.userId) ?? fail(404, 'not_found', 'Family member not found');
    Object.assign(p, c.body);
    const { ownerUserId: _o, ...dto } = p;
    return dto;
  });
  on('DELETE', '/patients/:id', (c) => {
    const p = db.patients.find((x) => x.id === c.params.id && x.ownerUserId === c.userId) ?? fail(404, 'not_found', 'Family member not found');
    if (p.relation === 'self') fail(409, 'cannot_delete_self', "You can't remove yourself");
    if (db.bookings.some((b) => b.patientId === p.id && !TERMINAL.includes(b.status))) fail(409, 'has_upcoming_bookings', 'Cancel their upcoming bookings first');
    db.patients.splice(db.patients.indexOf(p), 1);
    return { ok: true };
  });
  const validAddress = (b: Partial<T.AddressInput>) => {
    if (!b.line1?.trim()) fail(422, 'validation', 'Enter house and street', { field: 'line1' });
    if (!/^\d{6}$/.test(b.pincode ?? '')) fail(422, 'validation', 'Enter a 6-digit pincode', { field: 'pincode' });
  };
  on('GET', '/addresses', (c) => ({ items: db.addresses.filter((a) => a.userId === c.userId).map(({ userId: _u, ...a }) => a), nextCursor: null }));
  on('POST', '/addresses', (c) => { validAddress(c.body); const a = { ...(c.body as T.AddressInput), id: newId('ad'), userId: c.userId! }; db.addresses.push(a); const { userId: _u, ...dto } = a; return dto; });
  on('PATCH', '/addresses/:id', (c) => {
    const a = db.addresses.find((x) => x.id === c.params.id && x.userId === c.userId) ?? fail(404, 'not_found', 'Address not found');
    validAddress({ ...a, ...c.body });
    Object.assign(a, c.body);
    const { userId: _u, ...dto } = a;
    return dto;
  });
  on('DELETE', '/addresses/:id', (c) => {
    const a = db.addresses.find((x) => x.id === c.params.id && x.userId === c.userId) ?? fail(404, 'not_found', 'Address not found');
    db.addresses.splice(db.addresses.indexOf(a), 1);
    return { ok: true };
  });

  // Home, search, catalogue
  on('GET', '/home', (c) => {
    const u = userOf(c);
    const upcoming = db.bookings.filter((b) => b.customerId === u.id && !TERMINAL.includes(b.status) && new Date(b.endsAt).getTime() > now().getTime() - 3_600_000)
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0];
    return {
      user: userDto(u), upcoming: upcoming ? summary(upcoming) : null,
      quickActions: [{ key: 'doctor', label: 'Doctors' }, { key: 'lab', label: 'Lab tests' }, { key: 'diet', label: 'Dietitian' }, { key: 'reports', label: 'My reports' }],
      specialties: S.specialties.filter((s) => s.slug !== 'dietitian'),
      hospitals: S.hospitals.filter((h) => h.type !== 'diet_center').map((h) => hospitalSummary(h.id)),
      dietCard: { title: 'Your diet plan', subtitle: db.dietPrefs.get(u.id) ? 'See this week' : 'Build one in 1 minute', hasPlan: !!db.dietPrefs.get(u.id) },
      unreadNotifications: db.notifications.filter((n) => n.userId === u.id && !n.readAt).length,
    } satisfies T.HomeRes;
  });
  on('GET', '/specialties', () => ({ items: S.specialties, nextCursor: null }));

  on('GET', '/search', (c) => {
    const q = (c.query.q ?? '').trim().toLowerCase();
    const type = (c.query.type ?? 'all') as T.SearchType;
    const limit = Math.min(Number(c.query.limit ?? 10), 50);
    const offset = Number(c.query.cursor ?? 0);
    const today = istDateKey(now());
    const results: T.SearchResult[] = [];
    if (type === 'doctor' || type === 'diet' || type === 'all') {
      let list = S.providers.filter((p) => p.status === 'active' && (type === 'all' || (type === 'diet' ? p.kind === 'dietitian' : p.kind === 'doctor')));
      if (q) list = list.filter((p) => [p.name, p.qualification, ...specialtyNames(p.specialtyIds), hospital(p.hospitalId).name, hospital(p.hospitalId).area, hospital(p.hospitalId).city].join(' ').toLowerCase().includes(q));
      if (c.query.specialty) list = list.filter((p) => p.specialtyIds.some((id) => S.specialties.find((s) => s.id === id)?.slug === c.query.specialty));
      if (c.query.mode === 'clinic') list = list.filter((p) => p.clinicFeePaise !== null);
      if (c.query.mode === 'video') list = list.filter((p) => p.videoFeePaise !== null);
      if (c.query.gender) list = list.filter((p) => p.gender === c.query.gender);
      if (c.query.language) list = list.filter((p) => p.languages.some((l) => l.toLowerCase() === c.query.language.toLowerCase()));
      if (c.query.feeMax) {
        const max = Number(c.query.feeMax);
        list = list.filter((p) => Math.min(p.clinicFeePaise ?? Infinity, p.videoFeePaise ?? Infinity) <= max);
      }
      let sums = list.map(providerSummary);
      if (c.query.availableToday === 'true') {
        sums = sums.filter((s) => (['clinic', 'video'] as const).some((m) => providerSlots(S.providers.find((p) => p.id === s.id)!, today, m).some((x) => x.available) &&
          (m === 'clinic' ? s.clinicFeePaise : s.videoFeePaise) !== null));
      }
      const minFee = (s: T.ProviderSummary) => Math.min(s.clinicFeePaise ?? Infinity, s.videoFeePaise ?? Infinity);
      const sort = c.query.sort as T.SearchSort | undefined;
      if (sort === 'fee_low') sums.sort((a, b) => minFee(a) - minFee(b));
      else if (sort === 'fee_high') sums.sort((a, b) => minFee(b) - minFee(a));
      else if (sort === 'rating') sums.sort((a, b) => b.ratingAvg - a.ratingAvg);
      else if (sort === 'distance') sums.sort((a, b) => (a.hospital.distanceKm ?? 99) - (b.hospital.distanceKm ?? 99));
      else sums.sort((a, b) => (a.nextSlot?.startsAt ?? 'z').localeCompare(b.nextSlot?.startsAt ?? 'z') || b.ratingAvg - a.ratingAvg);
      results.push(...sums.map((provider) => ({ kind: 'provider' as const, provider })));
    }
    if (type === 'lab' || type === 'all') {
      const tests = S.labTests.filter((t) => !q || [t.name, t.code, ...t.includes].join(' ').toLowerCase().includes(q));
      results.push(...tests.map((test) => ({ kind: 'lab_test' as const, test })));
    }
    if (type === 'all' && q) {
      results.push(...S.hospitals.filter((h) => `${h.name} ${h.area}`.toLowerCase().includes(q)).map((h) => ({ kind: 'hospital' as const, hospital: hospitalSummary(h.id) })));
    }
    const items = results.slice(offset, offset + limit);
    return { items, total: results.length, nextCursor: offset + limit < results.length ? String(offset + limit) : null } satisfies T.SearchRes;
  });

  on('GET', '/providers/:id', (c) => {
    const p = provider(c.params.id);
    return { ...providerSummary(p), registrationNo: p.registrationNo, about: p.about, freeFollowUpDays: p.freeFollowUpDays, branch: hospital(p.hospitalId).branch, status: p.status } satisfies T.Provider;
  });
  on('GET', '/providers/:id/slots', (c) => {
    const p = provider(c.params.id);
    const mode = (c.query.mode ?? 'clinic') as 'clinic' | 'video';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c.query.date ?? '')) fail(422, 'validation', 'date must be YYYY-MM-DD', { field: 'date' });
    return { date: c.query.date, mode, slots: providerSlots(p, c.query.date, mode) } satisfies T.SlotsRes;
  });
  on('GET', '/labs/tests', (c) => {
    const q = (c.query.q ?? '').toLowerCase();
    const items = S.labTests.filter((t) => !q || [t.name, t.code, ...t.includes].join(' ').toLowerCase().includes(q))
      .sort((a, b) => Number(!!b.isPackage) - Number(!!a.isPackage));
    return { items, nextCursor: null };
  });
  on('GET', '/labs/tests/:id/slots', (c) => {
    const t = S.labTests.find((x) => x.id === c.params.id) ?? fail(404, 'not_found', 'Test not found');
    const mode = (c.query.mode ?? 'home') as 'home' | 'lab_visit';
    if (mode === 'home' && c.query.pincode && !/^68|^56/.test(c.query.pincode)) fail(422, 'pincode_not_served', "Home collection isn't available at this pincode yet");
    return { date: c.query.date, mode, slots: labSlots(t!, c.query.date, mode) } satisfies T.SlotsRes;
  });

  // Bookings
  on('POST', '/bookings/quote', (c) => {
    const { q, followUpOfId } = priceAndCheck(c, c.body);
    return { ...q, followUpOfId, refundPolicy: 'Full refund of the fee if you cancel 4 hours or more before. 50% between 1 and 4 hours.' } satisfies T.QuoteRes;
  });
  on('POST', '/bookings', (c) => {
    const b = c.body as T.CreateBookingReq;
    const { q, hospitalId, durationMin, followUpOfId, startsAt } = priceAndCheck(c, b);
    assertSlotFree(b, startsAt);
    if (b.mode === 'home') {
      if (!b.addressId || !db.addresses.some((a) => a.id === b.addressId && a.userId === c.userId)) fail(422, 'validation', 'Choose an address for home collection', { field: 'addressId' });
    }
    const counter = ++counters[b.type];
    const code = CODE_PREFIX[b.type] + (b.type === 'diet' ? String(counter).padStart(4, '0') : String(counter));
    const startsConfirmed = q.freeFollowUp || b.payMode === 'at_clinic';
    const booking: S.MockBooking = {
      id: newId('bk'), code, type: b.type, mode: b.mode, status: startsConfirmed ? 'confirmed' : 'pending_payment', customerId: c.userId!, patientId: b.patientId, hospitalId,
      providerId: b.providerId ?? null, labTestIds: b.labTestIds ?? [], startsAt: startsAt.toISOString(), endsAt: new Date(startsAt.getTime() + durationMin * 60_000).toISOString(),
      addressId: b.addressId ?? null, payMode: b.payMode, feePaise: q.feePaise, platformFeePaise: q.platformFeePaise, discountPaise: q.discountPaise, totalPaise: q.totalPaise,
      notes: b.notes?.trim() || null, cancelReason: null, cancelledBy: null, followUpOfId, rescheduledFromId: null, rescheduledToId: null, rescheduleCount: 0,
      tokenNo: b.mode === 'clinic' ? 1 + (counter % 20) : null, videoRoomId: b.mode === 'video' ? `room_${code}` : null,
      collectorName: null, collectorPhone: null, collectorEtaMin: null, createdAt: now().toISOString(), reviewed: false,
    };
    db.bookings.push(booking);
    db.events.push({ id: newId('ev'), bookingId: booking.id, from: null, to: booking.status, actorRole: 'customer', reason: null, at: now().toISOString() });
    let payment: T.PaymentOrder | null = null;
    if (!startsConfirmed) {
      const orderId = `order_${newId('rz')}`;
      db.payments.push({ id: newId('pay'), bookingId: booking.id, orderId, paymentId: null, status: 'created', amountPaise: q.totalPaise, method: null, capturedAt: null });
      payment = { razorpayOrderId: orderId, amountPaise: q.totalPaise, currency: 'INR', keyId: 'rzp_test_mock', testMode: true };
    } else {
      notify(c.userId!, 'booking_confirmed', 'Booking confirmed', `${bookingTitle(booking)}, ${fmtDay(booking.startsAt)} ${fmtTime(booking.startsAt)}.`, { path: `/booking/${booking.id}`, bookingId: booking.id });
    }
    return { booking: detail(booking), payment } satisfies T.CreateBookingRes;
  });

  on('POST', '/payments/test/complete', (c) => {
    const { bookingId, razorpayOrderId, outcome } = c.body as T.TestPaymentCompleteReq;
    const b = ownBooking(c, bookingId);
    const pay = db.payments.find((p) => p.bookingId === b.id && p.orderId === razorpayOrderId) ?? fail(404, 'not_found', 'Payment order not found');
    if (b.status !== 'pending_payment') fail(409, 'invalid_transition', 'This booking is not waiting for payment');
    if (outcome === 'failure') {
      pay!.status = 'failed';
      transition(b, 'payment_failed', 'system', 'test_failure');
    } else {
      Object.assign(pay!, { status: 'captured', paymentId: `pay_${newId('t')}`, method: 'upi', capturedAt: now().toISOString() });
      transition(b, 'confirmed', 'system');
      notify(b.customerId, 'booking_confirmed', 'Booking confirmed', `${bookingTitle(b)}, ${fmtDay(b.startsAt)} ${fmtTime(b.startsAt)}. Details also sent on WhatsApp.`, { path: `/booking/${b.id}`, bookingId: b.id });
    }
    return { booking: detail(b) } satisfies T.TestPaymentCompleteRes;
  });

  on('GET', '/bookings', (c) => {
    const status = c.query.status === 'past' ? 'past' : 'upcoming';
    const mine = db.bookings.filter((b) => b.customerId === c.userId);
    const isPast = (b: S.MockBooking) => TERMINAL.includes(b.status);
    const items = mine.filter((b) => (status === 'past' ? isPast(b) : !isPast(b)))
      .sort((a, b) => (status === 'past' ? b.startsAt.localeCompare(a.startsAt) : a.startsAt.localeCompare(b.startsAt)));
    const limit = Number(c.query.limit ?? 20);
    const offset = Number(c.query.cursor ?? 0);
    return { items: items.slice(offset, offset + limit).map(summary), nextCursor: offset + limit < items.length ? String(offset + limit) : null };
  });
  on('GET', '/bookings/:id', (c) => detail(ownBooking(c, c.params.id)));

  on('POST', '/bookings/:id/cancel', (c) => {
    const b = ownBooking(c, c.params.id);
    const can = canTransition(b.type, b.mode, b.status, 'cancelled_by_patient', 'customer').ok;
    const paid = db.payments.find((p) => p.bookingId === b.id && p.status === 'captured');
    const decision = paid ? refundFor(b, new Date(b.startsAt), now(), 'patient') : { refundPaise: 0, percent: 0 as const, includesPlatformFee: false, rule: 'nothing_paid' };
    if (c.query.preview === '1') return { refund: decision, canCancel: can } satisfies T.CancelPreviewRes;
    if (!can) fail(409, 'invalid_transition', `A booking that is "${STATUS_LABEL[b.status]}" can't be cancelled`);
    transition(b, 'cancelled_by_patient', 'customer', c.body?.reason ?? null);
    b.cancelReason = c.body?.reason ?? null;
    b.cancelledBy = 'patient';
    if (paid && decision.refundPaise > 0) {
      paid.status = decision.refundPaise >= paid.amountPaise ? 'refunded' : 'partially_refunded';
      db.refunds.push({ id: newId('rf'), paymentId: paid.id, bookingId: b.id, amountPaise: decision.refundPaise, reason: decision.rule, status: 'pending', utr: null, createdAt: now().toISOString() });
    }
    notify(b.customerId, 'general', 'Booking cancelled', decision.refundPaise > 0 ? `${rupees(decision.refundPaise)} will reach your account in 3 to 5 working days.` : `${b.code} is cancelled.`, { path: `/booking/${b.id}`, bookingId: b.id });
    return { booking: detail(b), refund: decision } satisfies T.CancelRes;
  });

  on('POST', '/bookings/:id/reschedule', (c) => {
    const old = ownBooking(c, c.params.id);
    if (!canTransition(old.type, old.mode, old.status, 'rescheduled', 'customer').ok) fail(409, 'invalid_transition', "This booking can't be rescheduled now");
    const hoursLeft = (new Date(old.startsAt).getTime() - now().getTime()) / 3_600_000;
    if (hoursLeft < DEFAULTS.freeRescheduleHours) fail(422, 'reschedule_too_late', `You can reschedule up to ${DEFAULTS.freeRescheduleHours} hours before. Cancel instead, or chat with support.`);
    if ((old.mode === 'video' || old.type === 'lab') && old.rescheduleCount >= 1) fail(422, 'reschedule_limit', 'This booking was already rescheduled once.');
    const startsAt = new Date(c.body?.startsAt);
    const reqLike: T.QuoteReq = { type: old.type, mode: old.mode, patientId: old.patientId, startsAt: startsAt.toISOString(), payMode: old.payMode, providerId: old.providerId ?? undefined, labTestIds: old.labTestIds };
    assertSlotFree(reqLike, startsAt);
    transition(old, 'rescheduled', 'customer', 'patient_reschedule');
    const counter = ++counters[old.type];
    const nb: S.MockBooking = {
      ...old, id: newId('bk'), code: CODE_PREFIX[old.type] + (old.type === 'diet' ? String(counter).padStart(4, '0') : String(counter)), status: 'confirmed',
      startsAt: startsAt.toISOString(), endsAt: new Date(startsAt.getTime() + (new Date(old.endsAt).getTime() - new Date(old.startsAt).getTime())).toISOString(),
      rescheduledFromId: old.id, rescheduledToId: null, rescheduleCount: old.rescheduleCount + 1, createdAt: now().toISOString(),
      videoRoomId: old.mode === 'video' ? `room_${newId('r')}` : null,
    };
    old.rescheduledToId = nb.id;
    db.bookings.push(nb);
    db.events.push({ id: newId('ev'), bookingId: nb.id, from: null, to: 'confirmed', actorRole: 'customer', reason: `rescheduled from ${old.code}`, at: now().toISOString() });
    const pay = db.payments.find((p) => p.bookingId === old.id);
    if (pay) pay.bookingId = nb.id; // payment carries over
    notify(nb.customerId, 'booking_confirmed', 'Booking rescheduled', `${bookingTitle(nb)}, now ${fmtDay(nb.startsAt)} ${fmtTime(nb.startsAt)}.`, { path: `/booking/${nb.id}`, bookingId: nb.id });
    return { booking: detail(nb), free: true } satisfies T.RescheduleRes;
  });

  on('POST', '/bookings/:id/review', (c) => {
    const b = ownBooking(c, c.params.id);
    if (b.status !== 'completed') fail(409, 'not_completed', 'You can review after the visit');
    if (b.reviewed) fail(409, 'already_reviewed', 'You already reviewed this visit');
    const r = Number(c.body?.rating);
    if (!(r >= 1 && r <= 5)) fail(422, 'validation', 'Pick 1 to 5 stars', { field: 'rating' });
    b.reviewed = true;
    return { ok: true };
  });

  on('GET', '/bookings/:id/video-token', (c) => {
    const b = ownBooking(c, c.params.id);
    if (b.mode !== 'video') fail(409, 'not_video', 'This is not a video booking');
    const opensAt = new Date(new Date(b.startsAt).getTime() - 10 * 60_000);
    if (!['confirmed', 'waiting_room', 'in_call'].includes(b.status)) fail(409, 'room_closed', 'This call is over or was cancelled');
    if (now().getTime() < opensAt.getTime()) fail(403, 'room_not_open', `The waiting room opens at ${fmtTime(opensAt)}`, { opensAt: opensAt.toISOString() });
    if (b.status === 'confirmed') transition(b, 'waiting_room', 'customer');
    return { roomId: b.videoRoomId!, token: `vt_${newId('t')}`, provider: 'test', opensAt: opensAt.toISOString(), expiresAt: new Date(new Date(b.endsAt).getTime() + 30 * 60_000).toISOString() } satisfies T.VideoTokenRes;
  });

  // Reports, prescriptions
  on('GET', '/reports', (c) => {
    const mine = db.patients.filter((p) => p.ownerUserId === c.userId).map((p) => p.id);
    const pid = c.query.patientId;
    if (pid && !mine.includes(pid)) fail(404, 'not_found', 'Family member not found');
    const want = (patientId: string) => (pid ? patientId === pid : mine.includes(patientId));
    const items: T.ReportItem[] = [];
    for (const r of db.reports.filter((x) => want(x.patientId))) {
      const b = db.bookings.find((x) => x.id === r.bookingId)!;
      items.push({ id: r.id, kind: 'lab', title: bookingTitle(b), source: hospital(b.hospitalId).name, date: r.releasedAt ?? b.startsAt, patient: patientMini(r.patientId), bookingId: b.id, status: r.status, summary: r.summary, sharedWith: r.sharedWith });
    }
    for (const rx of db.prescriptions) {
      const b = db.bookings.find((x) => x.id === rx.bookingId)!;
      if (!want(b.patientId)) continue;
      items.push({ id: rx.id, kind: 'prescription', title: `Prescription · ${provider(b.providerId!).name}`, source: `${b.mode === 'video' ? 'Video call' : 'Clinic visit'}`, date: rx.signedAt, patient: patientMini(b.patientId), bookingId: b.id, status: 'ready' });
    }
    items.sort((a, b) => b.date.localeCompare(a.date));
    return { items, nextCursor: null };
  });
  on('GET', '/reports/:id/file', (c) => {
    const r = db.reports.find((x) => x.id === c.params.id) ?? db.prescriptions.find((x) => x.id === c.params.id) ?? fail(404, 'not_found', 'Report not found');
    if ('status' in r! && r.status !== 'ready') fail(409, 'not_ready', 'This report is still being processed');
    return { url: `https://files.urbanhealth.in/mock/${c.params.id}.pdf?sig=mock`, expiresAt: new Date(now().getTime() + 5 * 60_000).toISOString() } satisfies T.FileUrlRes;
  });
  on('GET', '/prescriptions/:id', (c) => {
    const rx = db.prescriptions.find((x) => x.id === c.params.id) ?? fail(404, 'not_found', 'Prescription not found');
    const b = ownBooking(c, rx!.bookingId);
    const p = provider(b.providerId!);
    return {
      ...rx!, mode: b.mode,
      provider: { id: p.id, name: p.name, qualification: p.qualification, registrationNo: p.registrationNo, specialty: specialtyNames(p.specialtyIds)[0] },
      hospital: { id: b.hospitalId, name: hospital(b.hospitalId).name }, patient: patientMini(b.patientId),
    } satisfies T.Prescription;
  });

  // Notifications, devices
  on('GET', '/notifications', (c) => ({ items: db.notifications.filter((n) => n.userId === c.userId).map(({ userId: _u, ...n }) => n), nextCursor: null }));
  on('POST', '/notifications/read', (c) => {
    const ids: string[] | undefined = c.body?.ids;
    for (const n of db.notifications) if (n.userId === c.userId && !n.readAt && (!ids?.length || ids.includes(n.id))) n.readAt = now().toISOString();
    return { ok: true };
  });
  on('POST', '/devices', (c) => { db.devices.push({ userId: c.userId!, expoToken: c.body.expoToken }); return { ok: true }; });

  // Diet
  on('GET', '/diet/preferences', (c) => db.dietPrefs.get(c.userId!) ?? null);
  on('PUT', '/diet/preferences', (c) => {
    const p = c.body as T.DietPreference;
    if (!p.goal || !p.type) fail(422, 'validation', 'Pick a goal and what you eat');
    db.dietPrefs.set(c.userId!, { ...p, allergies: p.allergies ?? [], mealsPerDay: p.mealsPerDay ?? 4 });
    return db.dietPrefs.get(c.userId!);
  });
  on('GET', '/diet/plan', (c) => {
    const u = userOf(c);
    const pref = db.dietPrefs.get(u.id) ?? { goal: 'stay_healthy', type: 'veg', region: u.city ?? 'Kochi', allergies: [], mealsPerDay: 4 };
    const vegOk = (v: T.DietVideo) => (pref.type === 'nonveg' ? true : pref.type === 'egg' ? !v.dietTags.includes('nonveg') : v.dietTags.includes(pref.type) || v.dietTags.includes('veg') && pref.type === 'veg');
    const pool = S.dietVideos.filter((v) => v.id !== 'dv_prep' && vegOk(v));
    const pick = (i: number) => pool[i % pool.length];
    const days: T.DietDay['day'][] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
    const slots: T.DietMeal['slot'][] = ['breakfast', 'lunch', 'snack', 'dinner'];
    const week = days.map((day, di) => ({
      day,
      meals: slots.slice(0, Math.max(3, Math.min(4, pref.mealsPerDay))).map((slot, si) => {
        const v = pick(di * 3 + si * 2);
        return { slot, dish: v.title, videoId: v.id, videoMinutes: Math.round(v.durationSec / 60) };
      }),
    }));
    const dietitian = S.providers.find((p) => p.kind === 'dietitian' && hospital(p.hospitalId).city === (u.city ?? 'Kochi')) ?? S.providers.find((p) => p.kind === 'dietitian')!;
    return { preference: pref, isSample: !db.dietPrefs.get(u.id), week, mealPrep: S.dietVideos[0], dietitian: { id: dietitian.id, name: dietitian.name, videoFeePaise: dietitian.videoFeePaise, photoUrl: null } } satisfies T.DietPlanRes;
  });
  on('GET', '/diet/videos', (c) => {
    const q = (c.query.q ?? '').toLowerCase();
    return { items: S.dietVideos.filter((v) => (!q || `${v.title} ${v.dishName}`.toLowerCase().includes(q)) && (!c.query.tag || v.dietTags.includes(c.query.tag))), nextCursor: null };
  });
  on('GET', '/diet/videos/:id', (c) => S.dietVideos.find((v) => v.id === c.params.id) ?? fail(404, 'not_found', 'Video not found'));

  // Support (rules-based stand-in for the Claude SupportAgent)
  function botReply(userId: string, th: T.SupportThread & { userId: string }, body: string, intent?: string) {
    const add = (m: Omit<T.SupportMessage, 'id' | 'at'>) => th.messages.push({ ...m, id: newId('msg'), at: now().toISOString() });
    const text = body.toLowerCase();
    if (th.status === 'waiting_human' || th.status === 'with_human') {
      add({ from: 'system', body: 'Your message is with our team. They will reply here.' });
      return;
    }
    if (intent === 'human' || /talk to (a )?(person|human|someone)|agent|call me/.test(text)) {
      th.status = 'waiting_human';
      add({ from: 'system', body: 'A team member will join in about 5 min', meta: { etaMin: 5 } });
      return;
    }
    if (/medicine|dose|tablet|symptom|pain|fever|should i take/.test(text)) {
      add({ from: 'bot', body: "I can't give medical advice. I can book a doctor for you, or connect you to a person.", meta: { quickReplies: ['Book a doctor', 'Talk to a person'] } });
      return;
    }
    if (/refund/.test(text)) {
      const ref = [...db.refunds].reverse().find((r) => db.bookings.find((b) => b.id === r.bookingId)?.customerId === userId);
      if (!ref) { add({ from: 'bot', body: "I couldn't find a refund on your account. Which booking is this about?", meta: { quickReplies: ['Talk to a person'] } }); return; }
      const b = db.bookings.find((x) => x.id === ref.bookingId)!;
      add({ from: 'bot', body: ref.status === 'processed'
        ? `I found it. ${rupees(ref.amountPaise)} was refunded on ${fmtDay(ref.createdAt)} to your UPI account. Banks usually take 5 to 7 working days.`
        : `Your refund of ${rupees(ref.amountPaise)} is being processed. It usually reaches you in 3 to 5 working days.` });
      add({ from: 'bot', body: '', meta: { card: { kind: 'refund', bookingCode: b.code, amountPaise: ref.amountPaise, status: ref.status === 'processed' ? 'Sent' : 'Processing', utr: ref.utr } } });
      return;
    }
    if (/reschedul|change (the )?time/.test(text)) {
      const up = db.bookings.filter((b) => b.customerId === userId && !TERMINAL.includes(b.status)).sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0];
      if (up) {
        add({ from: 'bot', body: `You can pick a new time from the booking page. Your next booking is ${up.code} on ${fmtDay(up.startsAt)} at ${fmtTime(up.startsAt)}.` });
        add({ from: 'bot', body: '', meta: { card: { kind: 'booking', bookingId: up.id, title: bookingTitle(up), status: up.status } } });
      } else add({ from: 'bot', body: "You don't have an upcoming booking to reschedule." });
      return;
    }
    add({ from: 'bot', body: 'I can help with bookings, payments, refunds and reports. What do you need?', meta: { quickReplies: ['Reschedule', 'Refund status', 'Talk to a person'] } });
  }
  const threadOf = (c: Ctx, id: string) => {
    const th = db.threads.find((t) => t.id === id && t.userId === c.userId);
    if (!th) fail(404, 'not_found', 'Chat not found');
    return th!;
  };
  const threadDto = ({ userId: _u, ...t }: T.SupportThread & { userId: string }): T.SupportThread => ({ ...t, messages: [...t.messages] });
  on('POST', '/support/threads', (c) => {
    const th = { id: newId('th'), userId: c.userId!, status: 'bot' as T.SupportStatus, bookingId: c.body?.bookingId ?? null, createdAt: now().toISOString(), messages: [] as T.SupportMessage[] };
    th.messages.push({ id: newId('msg'), from: 'system', body: "I can help with bookings, payments and reports. I can't give medical advice.", at: now().toISOString() });
    if (c.body?.bookingId) {
      const b = ownBooking(c, c.body.bookingId);
      th.messages.push({ id: newId('msg'), from: 'bot', body: `Hi! I see you're asking about ${b.code} (${STATUS_LABEL[b.status]}). How can I help?`, at: now().toISOString(), meta: { quickReplies: ['Reschedule', 'Refund status', 'Talk to a person'] } });
    } else {
      th.messages.push({ id: newId('msg'), from: 'bot', body: 'Hi! How can I help you today?', at: now().toISOString(), meta: { quickReplies: ['Reschedule', 'Refund status', 'Talk to a person'] } });
    }
    db.threads.push(th);
    if (c.body?.body) {
      th.messages.push({ id: newId('msg'), from: 'user', body: c.body.body, at: now().toISOString() });
      botReply(c.userId!, th, c.body.body);
    }
    return threadDto(th);
  });
  on('GET', '/support/threads/:id', (c) => threadDto(threadOf(c, c.params.id)));
  on('POST', '/support/threads/:id/messages', (c) => {
    const th = threadOf(c, c.params.id);
    const body = String(c.body?.body ?? '').trim();
    if (!body) fail(422, 'validation', 'Type a message', { field: 'body' });
    th.messages.push({ id: newId('msg'), from: 'user', body, at: now().toISOString() });
    botReply(c.userId!, th, body, c.body?.intent);
    return threadDto(th);
  });

  // ── Dispatcher ────────────────────────────────────────────────────
  function match(pattern: string, path: string) {
    const a = pattern.split('/');
    const b = path.split('/');
    if (a.length !== b.length) return null;
    const params: Record<string, string> = {};
    for (let i = 0; i < a.length; i++) {
      if (a[i].startsWith(':')) params[a[i].slice(1)] = decodeURIComponent(b[i]);
      else if (a[i] !== b[i]) return null;
    }
    return params;
  }

  async function handle(req: TransportRequest): Promise<TransportResponse> {
    if (opts.latencyMs) await new Promise((r) => setTimeout(r, opts.latencyMs! * (0.6 + Math.random() * 0.8)));
    const path = req.path.split('?')[0];
    const idemKey = req.headers['Idempotency-Key'];
    const auth = req.headers.Authorization?.replace(/^Bearer /, '') ?? null;
    const sessionUser = auth ? db.access.get(auth) : undefined;
    const idemScope = idemKey ? `${sessionUser?.userId ?? 'anon'}:${req.method}:${path}:${idemKey}` : null;
    if (idemScope && db.idempotency.has(idemScope)) return db.idempotency.get(idemScope)!;
    try {
      for (const [m, pattern, h, needsAuth] of routes) {
        if (m !== req.method) continue;
        const params = match(pattern, path);
        if (!params) continue;
        let userId: string | null = null;
        if (needsAuth) {
          if (!auth) fail(401, 'unauthorized', 'Sign in to continue');
          if (!sessionUser) fail(401, 'invalid_token', 'Session ended');
          if (sessionUser!.exp < now().getTime()) fail(401, 'token_expired', 'Access token expired');
          if (db.users.find((u) => u.id === sessionUser!.userId)?.deletedAt) fail(401, 'account_deleted', 'This account is being deleted');
          userId = sessionUser!.userId;
        }
        simulate();
        const query = Object.fromEntries(Object.entries(req.query ?? {}).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, String(v)]));
        const body = h({ req, params, query, body: req.body ?? {}, userId, now: now() });
        const res = { status: 200, body: JSON.parse(JSON.stringify(body ?? null)) };
        if (idemScope) db.idempotency.set(idemScope, res);
        return res;
      }
      fail(404, 'route_not_found', `No mock route for ${req.method} ${path}${buildQueryString(req.query)}`);
    } catch (e) {
      if (e instanceof HttpError) return { status: e.status, body: { error: { code: e.code, message: e.message, ...e.extra } } };
      return { status: 500, body: { error: { code: 'server_error', message: (e as Error).message } } };
    }
    return { status: 500, body: null };
  }

  const transport: Transport = (req) => handle(req);
  return {
    transport,
    db,
    /** Test/demo helper: move a booking as another actor (e.g. the lab or doctor). */
    advance(bookingId: string, to: BookingStatus, role: Role) {
      const b = db.bookings.find((x) => x.id === bookingId) ?? fail(404, 'not_found', 'Booking not found');
      return transition(b!, to, role);
    },
    expireAccessTokens() { for (const v of db.access.values()) v.exp = 0; },
    istToday: () => istDateKey(now()),
    istHour: () => istParts(now()).hh,
  };
}
export type MockServer = ReturnType<typeof createMockServer>;
