// In-memory fake backend that speaks the same wire format as services/api (see ../wire.ts), so mock mode runs
// the same adapters as production. Every booking status change goes through `transition()`, which asks
// `canTransition()` from @uh/shared exactly like the real API does. Money comes from shared `quote()` / `refundFor()`.
import {
  AddressBody, AuthResponse, BookingBody, BookingCreateResponse, BookingDTO, CancelBody, ConsentsBody, DeviceBody, DietPreferenceBody, MePatch,
  NotificationsReadBody, OtpSendBody, OtpSendResponse, OtpVerifyBody, PatientBody, PaymentTestCompleteBody, PaymentVerifyBody, QuoteDTO, RefreshBody,
  RefundPreview, RescheduleBody, ReviewBody, SearchQuery, SlotDTO, SupportMessageBody, SupportThreadBody, UserDTO,
  CODE_PREFIX, DEFAULTS, STATUS_LABEL, TERMINAL, canTransition, nextStatuses, quote, refundFor, rupees, type BookingStatus, type Role,
} from '@uh/shared';
import { z } from 'zod';
import { buildQueryString, type Transport, type TransportRequest, type TransportResponse } from '../client';
import type * as T from '../types';
import type * as W from '../wire';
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
    // Labs and a call starting soon round down (so the call is always inside its 10-minute room window); others to the nearest slot.
    const snapped = type === 'lab' || Math.abs(offsetMin) < 60 ? Math.floor(ms / step) * step : Math.round(ms / step) * step;
    return new Date(snapped).toISOString();
  };

  // ── Tables ────────────────────────────────────────────────────────
  const db = {
    users: S.seedUsers.map((u) => ({ ...u })),
    patients: S.seedPatients.map((p) => ({ ...p })),
    addresses: S.seedAddresses.map((a) => ({ ...a })),
    consents: new Map<string, W.WConsents>([[S.seedUserId, { whatsapp: true, shareReports: true, marketing: false }]]),
    hospitalAccess: [
      { id: 'ha_periyar', userId: S.seedUserId, hospitalId: 'h_periyar', grantedAt: at(-5 * 24 * 60), expiresAt: at(25 * 24 * 60) as string | null },
      { id: 'ha_malabar', userId: S.seedUserId, hospitalId: 'h_malabar', grantedAt: at(-21 * 24 * 60), expiresAt: null as string | null },
    ],
    dietPrefs: new Map<string, T.DietPreference | null>(Object.entries(S.seedDietPreference)),
    bookings: [] as S.MockBooking[],
    events: [] as S.MockEvent[],
    payments: [] as S.MockPayment[],
    refunds: [] as S.MockRefund[],
    prescriptions: [] as S.MockPrescription[],
    reports: [] as S.MockLabReport[],
    notifications: [] as (T.AppNotification & { userId: string })[],
    devices: [] as { userId: string; expoToken: string }[],
    threads: [] as (W.WThread & { userId: string; messages: W.WSupportMessage[] })[],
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
  function nextSlot(p: S.MockProvider, only?: 'clinic' | 'video'): T.ProviderSummary['nextSlot'] {
    const today = istDateKey(now());
    for (let i = 0; i < 7; i++) {
      const key = addDaysKey(today, i);
      const cands = (['clinic', 'video'] as const).filter((m) => (!only || m === only) && (m === 'clinic' ? p.clinicFeePaise : p.videoFeePaise) !== null)
        .flatMap((m) => providerSlots(p, key, m).filter((s) => s.available).map((s) => ({ startsAt: s.startsAt, mode: m })));
      cands.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
      if (cands[0]) return cands[0];
    }
    return null;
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
  // ── Wire DTO builders (mirror services/api/src/lib/dto.ts and route files) ──
  const mini = (id: string): W.WHospitalMini => { const h = hospital(id); return { id: h.id, name: h.name, area: h.area, city: h.city }; };
  function providerHit(p: S.MockProvider, mode?: 'clinic' | 'video'): W.WProviderHit {
    const next = nextSlot(p, mode);
    const h = hospital(p.hospitalId);
    return {
      kind: p.kind, id: p.id, name: p.name, qualification: p.qualification, experienceYears: p.experienceYears, gender: p.gender, languages: p.languages,
      specialties: specialtyNames(p.specialtyIds), photoUrl: null, clinicFeePaise: p.clinicFeePaise, videoFeePaise: p.videoFeePaise,
      modes: [...new Set(p.schedules.map((s) => s.mode))], hospital: mini(p.hospitalId), rank: 0, distanceKm: h.distanceKm ?? null,
      nextSlotAt: next?.startsAt ?? null, rating: p.ratingCount ? p.ratingAvg : null, ratingCount: p.ratingCount,
      feePaise: mode === 'video' ? p.videoFeePaise : p.clinicFeePaise,
    };
  }
  const labWire = (t: T.LabTest): W.WLabTest => ({
    kind: 'lab_test', id: t.id, name: t.name, code: t.code, includes: t.includes, sampleType: t.sampleType, fastingHours: t.fastingHours,
    feePaise: t.pricePaise, homeCollection: t.homeCollection, tatHours: t.tatHours, hospital: mini(t.hospitalId),
  });
  function bookingWire(b: S.MockBooking, withTests = false): W.WBooking {
    const p = b.providerId ? provider(b.providerId) : null;
    const pt = db.patients.find((x) => x.id === b.patientId)!;
    return {
      id: b.id, code: b.code, type: b.type, mode: b.mode, status: b.status, statusLabel: STATUS_LABEL[b.status], patientId: b.patientId, customerId: b.customerId,
      hospitalId: b.hospitalId, branchId: b.type === 'lab' ? null : hospital(b.hospitalId).branch.id, providerId: b.providerId, labTestIds: b.labTestIds,
      startsAt: b.startsAt, endsAt: b.endsAt, addressId: b.addressId, payMode: b.payMode, feePaise: b.feePaise, platformFeePaise: b.platformFeePaise,
      discountPaise: b.discountPaise, totalPaise: b.totalPaise, paidAtClinic: false, notes: b.notes, cancelReason: b.cancelReason, cancelledBy: b.cancelledBy,
      followUpOfId: b.followUpOfId, rescheduledFromId: b.rescheduledFromId, rescheduleCount: b.rescheduleCount, tokenNo: b.tokenNo, videoRoomId: b.videoRoomId,
      collectorUserId: b.collectorName ? `col_${b.collectorName.split(' ')[0].toLowerCase()}` : null, collectorEtaMin: b.collectorEtaMin, createdAt: b.createdAt,
      patient: { id: pt.id, name: pt.name, relation: pt.relation },
      provider: p ? { id: p.id, name: p.name, kind: p.kind, qualification: p.qualification, photoUrl: null } : null,
      hospital: mini(b.hospitalId),
      ...(withTests ? { labTests: b.labTestIds.map((id) => { const t = S.labTests.find((x) => x.id === id)!; return { id: t.id, name: t.name, priceP: t.pricePaise }; }) } : {}),
      nextActions: nextStatuses(b.type, b.mode, b.status, 'customer'),
      prescriptionId: db.prescriptions.find((r) => r.bookingId === b.id)?.id ?? null,
      dietPlanId: null,
      labReportId: db.reports.find((r) => r.bookingId === b.id && r.status === 'ready')?.id ?? null,
    };
  }
  function detailWire(b: S.MockBooking): W.WBookingDetail {
    const h = hospital(b.hospitalId);
    const rx = db.prescriptions.find((r) => r.bookingId === b.id);
    const rep = db.reports.find((r) => r.bookingId === b.id);
    const addr = b.addressId ? db.addresses.find((a) => a.id === b.addressId) : null;
    // The detail carries prescriptionId/dietPlanId and a labReport object instead of the list's labReportId.
    const { labReportId: _l, ...base } = bookingWire(b, true);
    return {
      ...base,
      timeline: db.events.filter((e) => e.bookingId === b.id).map((e) => ({ from: e.from, to: e.to, label: STATUS_LABEL[e.to], actorRole: e.actorRole, reason: e.reason, at: e.at })),
      payments: db.payments.filter((p) => p.bookingId === b.id).map((p) => ({ id: p.id, status: p.status, amountPaise: p.amountPaise, refundedPaise: db.refunds.filter((r) => r.paymentId === p.id).reduce((a, r) => a + r.amountPaise, 0), method: p.method, orderId: p.orderId, capturedAt: p.capturedAt })),
      refunds: db.refunds.filter((r) => r.bookingId === b.id).map((r) => ({ id: r.id, amountPaise: r.amountPaise, status: r.status, reason: r.reason, rule: r.reason, utr: r.utr, createdAt: r.createdAt, processedAt: r.status === 'processed' ? r.createdAt : null })),
      prescriptionId: rx?.id ?? null, dietPlanId: null,
      labReport: rep ? { id: rep.id, status: rep.status, summary: rep.summary ? { inRange: rep.summary.inRange, flagged: rep.summary.flagged } : null } : null,
      review: b.reviewed ? { rating: 5, text: null } : null,
      address: addr ? { id: addr.id, label: addr.label, line1: addr.line1, area: addr.area, city: addr.city, pincode: addr.pincode } : null,
      branch: b.type === 'lab' ? null : { id: h.branch.id, name: h.branch.name, line1: h.branch.line1, area: h.branch.area, city: h.branch.city, lat: h.branch.lat, lng: h.branch.lng, phone: h.branch.phone },
    };
  }
  const slotWire = (s: T.Slot, mode: W.WSlot['mode'], branchId: string | null, capacity = 1): W.WSlot => ({ ...s, mode, branchId, capacity, booked: s.available ? 0 : capacity });

  function findFollowUp(userId: string, providerId: string | undefined, patientId: string, startsAt: Date) {
    if (!providerId) return null;
    const p = provider(providerId);
    return db.bookings.find((b) => b.customerId === userId && b.providerId === providerId && b.patientId === patientId && b.status === 'completed' &&
      startsAt.getTime() - new Date(b.startsAt).getTime() <= p.freeFollowUpDays * 86_400_000 && startsAt.getTime() > new Date(b.startsAt).getTime()) ?? null;
  }

  function priceAndCheck(c: Ctx, b: T.QuoteReq) {
    if (!db.patients.some((p) => p.id === b.patientId && p.ownerUserId === c.userId)) fail(400, 'validation_error', 'Choose who this booking is for', { field: 'patientId' });
    const startsAt = new Date(b.startsAt);
    if (isNaN(startsAt.getTime())) fail(400, 'validation_error', 'Pick a time', { field: 'startsAt' });
    let fee = 0;
    let hospitalId = b.hospitalId ?? '';
    let durationMin = 30;
    if (b.type === 'lab') {
      const tests = (b.labTestIds ?? []).map((id) => S.labTests.find((t) => t.id === id) ?? fail(400, 'validation_error', 'Unknown test'));
      if (!tests.length) fail(400, 'validation_error', 'Add at least one test', { field: 'labTestIds' });
      if (b.mode !== 'home' && b.mode !== 'lab_visit') fail(400, 'validation_error', 'Choose home collection or lab visit');
      if (b.mode === 'home' && tests.some((t) => !t.homeCollection)) fail(422, 'home_not_available', 'One of these tests needs a lab visit');
      fee = tests.reduce((a, t) => a + t.pricePaise, 0);
      hospitalId = tests[0].hospitalId;
      durationMin = 60;
    } else {
      const p = provider(b.providerId ?? '');
      if ((b.type === 'diet') !== (p.kind === 'dietitian')) fail(400, 'validation_error', 'Wrong booking type for this provider');
      if (b.mode !== 'clinic' && b.mode !== 'video') fail(400, 'validation_error', 'Choose clinic or video');
      const f = b.mode === 'video' ? p.videoFeePaise : p.clinicFeePaise;
      if (f === null) fail(422, 'mode_not_offered', `${p.name} does not offer ${b.mode} visits`);
      fee = f!;
      hospitalId = p.hospitalId;
      durationMin = b.mode === 'video' ? (p.kind === 'dietitian' ? 30 : 15) : 30;
    }
    if (b.payMode === 'at_clinic' && b.mode !== 'clinic' && b.mode !== 'lab_visit') fail(400, 'validation_error', 'Pay at clinic is only for visits in person', { field: 'payMode' });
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

  // ── Routes (wire format of services/api) ───────────────────────────
  const routes: [string, string, Handler, boolean][] = [];
  const on = (method: string, pattern: string, h: Handler, auth = true) => routes.push([method, pattern, h, auth]);
  const page = <X>(items: X[], c: Ctx, def = 20) => {
    const limit = Math.min(Number(c.query.limit ?? def), 100);
    const offset = Number(c.query.cursor ?? 0);
    return { items: items.slice(offset, offset + limit), nextCursor: offset + limit < items.length ? String(offset + limit) : null };
  };

  // Auth
  on('POST', '/auth/otp/send', (c) => {
    const { target, channel = 'whatsapp' } = c.body as { target: string; channel?: T.OtpChannel };
    if (channel !== 'whatsapp' && channel !== 'email') fail(400, 'validation_error', 'Choose WhatsApp or email', { field: 'channel' });
    if (channel === 'whatsapp' && !/^\+91[6-9]\d{9}$/.test(target ?? '')) fail(400, 'validation_error', 'Enter a valid 10-digit mobile number', { field: 'target' });
    if (channel === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target ?? '')) fail(400, 'validation_error', 'Enter a valid email address', { field: 'target' });
    const n = now().getTime();
    const recent = db.sends.filter((s) => s.target === target && n - s.at < 3_600_000);
    if (recent.length >= 5) fail(429, 'rate_limited', 'Too many codes sent. Try again in an hour.', { retryAfterSec: 3600 });
    const last = recent[recent.length - 1];
    if (last && n - last.at < 30_000) fail(429, 'resend_too_soon', 'Wait a few seconds before asking for a new code.', { retryAfterSec: Math.ceil((30_000 - (n - last.at)) / 1000) });
    if (channel === 'whatsapp' && target.endsWith(WA_FAIL_SUFFIX)) fail(502, 'channel_failed', "We couldn't reach WhatsApp. Get the code by email instead.");
    db.sends.push({ target, at: n });
    const challengeId = newId('otp');
    db.challenges.set(challengeId, { target, channel, attempts: 0, expiresAt: n + 5 * 60_000, consumed: false, sentAt: n });
    const deliveredTo = channel === 'whatsapp' ? `+91 ${target.slice(3, 5)}••• ••${target.slice(-3)}` : target.replace(/^(.)(.*)(@.*)$/, (_m, a, b, d) => a + '•'.repeat(Math.min(6, b.length)) + d);
    return { challengeId, channel, deliveredTo, expiresAt: new Date(n + 5 * 60_000).toISOString(), resendAfterSec: 30 } satisfies W.WOtpSend;
  }, false);

  on('POST', '/auth/otp/verify', (c) => {
    const { challengeId, code } = c.body as T.OtpVerifyReq;
    const ch = db.challenges.get(challengeId);
    if (!ch || ch.consumed) fail(400, 'otp_invalid', 'This code has expired. Ask for a new one.');
    if (now().getTime() > ch!.expiresAt) fail(400, 'otp_expired', 'This code has expired. Ask for a new one.');
    if (ch!.attempts >= 5) fail(429, 'too_many_attempts', 'Too many wrong tries. Ask for a new code.', { attemptsLeft: 0 });
    if (code !== TEST_OTP) {
      ch!.attempts += 1;
      const left = 5 - ch!.attempts;
      if (left <= 0) fail(429, 'too_many_attempts', 'Too many wrong tries. Ask for a new code.', { attemptsLeft: 0 });
      fail(400, 'invalid_code', `That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.`, { attemptsLeft: left });
    }
    ch!.consumed = true;
    let user = db.users.find((u) => (ch!.channel === 'whatsapp' ? u.phone === ch!.target : u.email === ch!.target));
    let isNew = false;
    if (!user) {
      user = { id: newId('u'), phone: ch!.channel === 'whatsapp' ? ch!.target : null, email: ch!.channel === 'email' ? ch!.target : null, name: null, gender: null, dob: null, city: null, createdAt: now().toISOString() };
      db.users.push(user);
      db.consents.set(user.id, { whatsapp: true, shareReports: true, marketing: false });
      isNew = true;
    }
    user.deletedAt = null; // signing in again cancels a pending deletion (as the API does)
    return { ...issueTokens(user.id), user: userDto(user), isNew: isNew || !user.name } satisfies W.WAuth;
  }, false);

  function issueTokens(userId: string) {
    const access = newId('acc');
    // Mock-only: the refresh token carries the user id so a seeded session survives an app reload.
    const refresh = `ref.${userId}.${newId('r')}`;
    db.access.set(access, { userId, exp: now().getTime() + accessTtlMs });
    db.refresh.set(refresh, userId);
    return { access, refresh, accessExpiresIn: accessTtlMs / 1000 };
  }
  const userDto = (u: S.MockUser): W.WUser => ({ id: u.id, phone: u.phone, email: u.email, name: u.name, role: 'customer', hospitalId: null, gender: u.gender, dob: u.dob, city: u.city, profileComplete: !!u.name });

  on('POST', '/auth/refresh', (c) => {
    const token = String(c.body?.refresh ?? '');
    let userId = db.refresh.get(token);
    // After a reload the in-memory map is empty: accept a well-formed token for a user that still exists.
    if (!userId && token.startsWith('ref.') && !db.refresh.size) {
      const uid = token.split('.')[1];
      if (db.users.some((u) => u.id === uid && !u.deletedAt)) userId = uid;
    }
    if (!userId) fail(401, 'invalid_refresh', 'Session ended');
    db.refresh.delete(token); // rotated on each use
    return { ...issueTokens(userId!), user: userDto(db.users.find((u) => u.id === userId)!), isNew: false } satisfies W.WAuth;
  }, false);
  on('POST', '/auth/logout', (c) => { db.refresh.delete(c.body?.refresh); return { ok: true }; }, false);

  // Me
  on('GET', '/me', (c) => ({ ...userDto(userOf(c)), hospital: null }));
  on('PATCH', '/me', (c) => {
    const u = userOf(c);
    const b = c.body as T.MePatch;
    if (b.name !== undefined && (b.name ?? '').trim().length < 1) fail(400, 'validation_error', 'Enter your full name', { field: 'name' });
    Object.assign(u, b);
    let self = db.patients.find((p) => p.ownerUserId === u.id && p.relation === 'self');
    if (!self && u.name) {
      self = { id: newId('pt'), ownerUserId: u.id, name: u.name, relation: 'self', gender: u.gender ?? null, dob: u.dob ?? null, bloodGroup: null };
      db.patients.unshift(self);
    } else if (self) Object.assign(self, { name: u.name ?? self.name, gender: u.gender ?? self.gender, dob: u.dob ?? self.dob });
    return userDto(u);
  });
  on('GET', '/me/consents', (c) => db.consents.get(c.userId!) ?? { whatsapp: true, shareReports: true, marketing: false });
  on('PUT', '/me/consents', (c) => {
    const cur = db.consents.get(c.userId!) ?? { whatsapp: true, shareReports: true, marketing: false };
    const next: W.WConsents = { whatsapp: c.body.whatsapp ?? cur.whatsapp, shareReports: c.body.shareReports ?? cur.shareReports, marketing: c.body.marketing ?? cur.marketing };
    db.consents.set(c.userId!, next);
    return next;
  });
  on('DELETE', '/me', (c) => {
    const u = userOf(c);
    u.deletedAt = now().toISOString();
    for (const [k, v] of db.refresh) if (v === u.id) db.refresh.delete(k);
    return { ok: true, scheduledFor: new Date(now().getTime() + 30 * 86_400_000).toISOString() };
  });

  // Hospital access to my family list (granted by a desk consent code on WhatsApp)
  on('GET', '/me/hospital-access', (c) => ({
    items: db.hospitalAccess.filter((g) => g.userId === c.userId && (!g.expiresAt || g.expiresAt > now().toISOString()))
      .sort((a, b) => b.grantedAt.localeCompare(a.grantedAt))
      .map((g): W.WHospitalAccess => ({ id: g.id, hospital: mini(g.hospitalId), grantedAt: g.grantedAt, expiresAt: g.expiresAt })),
    nextCursor: null,
  }));
  on('DELETE', '/me/hospital-access/:id', (c) => {
    const g = db.hospitalAccess.find((x) => x.id === c.params.id && x.userId === c.userId) ?? fail(404, 'not_found', 'Access not found');
    db.hospitalAccess.splice(db.hospitalAccess.indexOf(g!), 1);
    return { ok: true };
  });

  // Patients and addresses
  const patientDto = ({ ownerUserId: _o, ...p }: (typeof db.patients)[number]): W.WPatient => ({ id: p.id, name: p.name, relation: p.relation, gender: p.gender ?? null, dob: p.dob ?? null, bloodGroup: p.bloodGroup ?? null });
  on('GET', '/patients', (c) => ({ items: db.patients.filter((p) => p.ownerUserId === c.userId).map(patientDto), nextCursor: null }));
  on('POST', '/patients', (c) => {
    if (!c.body.name?.trim()) fail(400, 'validation_error', 'Enter a name', { field: 'name' });
    if (c.body.relation === 'self' && db.patients.some((p) => p.ownerUserId === c.userId && p.relation === 'self')) fail(403, 'self_exists', 'You already have a self profile; edit it instead');
    const p = { id: newId('pt'), ownerUserId: c.userId!, name: c.body.name, relation: c.body.relation, gender: c.body.gender ?? null, dob: c.body.dob ?? null, bloodGroup: c.body.bloodGroup ?? null };
    db.patients.push(p);
    return patientDto(p);
  });
  on('PATCH', '/patients/:id', (c) => {
    const p = db.patients.find((x) => x.id === c.params.id && x.ownerUserId === c.userId) ?? fail(404, 'not_found', 'Patient not found');
    Object.assign(p!, c.body);
    return patientDto(p!);
  });
  on('DELETE', '/patients/:id', (c) => {
    const p = db.patients.find((x) => x.id === c.params.id && x.ownerUserId === c.userId) ?? fail(404, 'not_found', 'Patient not found');
    if (p!.relation === 'self') fail(403, 'self_profile', 'The self profile cannot be removed');
    db.patients.splice(db.patients.indexOf(p!), 1);
    return { ok: true };
  });
  const addressDto = ({ userId: _u, ...a }: (typeof db.addresses)[number]): W.WAddress => a;
  const validAddress = (b: Partial<T.AddressInput>) => {
    if (!b.line1?.trim()) fail(400, 'validation_error', 'Enter house and street', { field: 'line1' });
    if (!/^\d{6}$/.test(b.pincode ?? '')) fail(400, 'validation_error', 'Enter a 6-digit pincode', { field: 'pincode' });
  };
  on('GET', '/addresses', (c) => ({ items: db.addresses.filter((a) => a.userId === c.userId).map(addressDto), nextCursor: null }));
  on('POST', '/addresses', (c) => { validAddress(c.body); const a = { ...(c.body as T.AddressInput), id: newId('ad'), userId: c.userId! }; db.addresses.push(a); return addressDto(a); });
  on('PATCH', '/addresses/:id', (c) => {
    const a = db.addresses.find((x) => x.id === c.params.id && x.userId === c.userId) ?? fail(404, 'not_found', 'Address not found');
    validAddress({ ...a, ...c.body });
    Object.assign(a!, c.body);
    return addressDto(a!);
  });
  on('DELETE', '/addresses/:id', (c) => {
    const a = db.addresses.find((x) => x.id === c.params.id && x.userId === c.userId) ?? fail(404, 'not_found', 'Address not found');
    db.addresses.splice(db.addresses.indexOf(a!), 1);
    return { ok: true };
  });

  // Home and discovery
  const UPCOMING: BookingStatus[] = ['pending_payment', 'confirmed', 'checked_in', 'with_doctor', 'waiting_room', 'in_call', 'collector_assigned', 'collector_on_way', 'collector_arrived', 'sample_collected', 'processing'];
  const HOME_UPCOMING: BookingStatus[] = UPCOMING.filter((s) => s !== 'sample_collected' && s !== 'processing');
  on('GET', '/home', (c) => {
    const u = userOf(c);
    const upcoming = db.bookings.filter((b) => b.customerId === u.id && new Date(b.endsAt).getTime() >= now().getTime() && HOME_UPCOMING.includes(b.status))
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0];
    const pref = db.dietPrefs.get(u.id);
    const v = S.dietVideos[0];
    return {
      greetingName: u.name, upcoming: upcoming ? bookingWire(upcoming) : null,
      quickActions: [{ key: 'book_doctor', label: 'Book a doctor', route: '/search?type=doctor' }, { key: 'lab_test', label: 'Book a lab test', route: '/search?type=lab' }],
      specialties: S.specialties.filter((s) => s.slug !== 'dietitian').slice(0, 8).map((s) => ({ id: s.id, name: s.name, slug: s.slug, icon: s.icon ?? null })),
      dietCard: { hasPreferences: !!pref, goal: pref?.goal ?? null, video: { id: v.id, title: v.title, youtubeId: v.youtubeId, durationSec: v.durationSec } },
      unreadNotifications: db.notifications.filter((n) => n.userId === u.id && !n.readAt).length,
    } satisfies W.WHome;
  });
  on('GET', '/specialties', () => ({ items: S.specialties.map((s) => ({ ...s, icon: s.icon ?? null })), nextCursor: null }), false);

  on('GET', '/search', (c) => {
    const q = (c.query.q ?? '').trim().toLowerCase();
    const type = (c.query.type ?? 'all') as T.SearchType;
    const mode = c.query.mode as 'clinic' | 'video' | undefined;
    const today = istDateKey(now());
    let hits: W.WSearchHit[] = [];
    if (type === 'doctor' || type === 'diet' || type === 'all') {
      let list = S.providers.filter((p) => p.status !== 'inactive' && (type === 'all' || (type === 'diet' ? p.kind === 'dietitian' : p.kind === 'doctor')));
      if (q) list = list.filter((p) => [p.name, p.qualification, ...specialtyNames(p.specialtyIds), hospital(p.hospitalId).name, hospital(p.hospitalId).area, hospital(p.hospitalId).city].join(' ').toLowerCase().includes(q));
      if (c.query.specialty) list = list.filter((p) => p.specialtyIds.some((id) => S.specialties.find((s) => s.id === id)?.slug === c.query.specialty));
      if (mode) list = list.filter((p) => p.schedules.some((s) => s.mode === mode) && (mode === 'clinic' ? p.clinicFeePaise : p.videoFeePaise) !== null);
      if (c.query.gender) list = list.filter((p) => p.gender === c.query.gender);
      if (c.query.language) list = list.filter((p) => p.languages.some((l) => l.toLowerCase() === c.query.language.toLowerCase()));
      if (c.query.feeMax) list = list.filter((p) => ((mode === 'video' ? p.videoFeePaise : p.clinicFeePaise) ?? p.videoFeePaise ?? Infinity) <= Number(c.query.feeMax));
      hits.push(...list.map((p) => providerHit(p, mode)));
    }
    if (type === 'lab' || type === 'all') {
      hits.push(...S.labTests.filter((t) => (!q || [t.name, t.code, ...t.includes].join(' ').toLowerCase().includes(q)) && (!c.query.feeMax || t.pricePaise <= Number(c.query.feeMax)))
        .map((t) => ({ ...labWire(t), kind: 'lab_test' as const, rank: 0, distanceKm: hospital(t.hospitalId).distanceKm ?? null, nextSlotAt: null, rating: null })));
    }
    if (c.query.availableToday === 'true') hits = hits.filter((h) => h.kind === 'lab_test' || (h.nextSlotAt && istDateKey(h.nextSlotAt) === today));
    const sort = c.query.sort as W.WSearchSort | undefined;
    const nl = (a: number | null | undefined, b: number | null | undefined) => (a == null ? (b == null ? 0 : 1) : b == null ? -1 : a - b);
    if (sort === 'fee') hits.sort((a, b) => nl(a.feePaise ?? (a.kind !== 'lab_test' ? a.videoFeePaise : null), b.feePaise ?? (b.kind !== 'lab_test' ? b.videoFeePaise : null)));
    else if (sort === 'rating') hits.sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1));
    else if (sort === 'distance') hits.sort((a, b) => nl(a.distanceKm, b.distanceKm));
    else hits.sort((a, b) => nl(a.nextSlotAt ? Date.parse(a.nextSlotAt) : null, b.nextSlotAt ? Date.parse(b.nextSlotAt) : null) || (b.rating ?? -1) - (a.rating ?? -1));
    return { ...page(hits, c), total: hits.length } satisfies W.WSearch;
  }, false);

  on('GET', '/providers/:id', (c) => {
    const p = provider(c.params.id);
    const h = hospital(p.hospitalId);
    return {
      id: p.id, kind: p.kind, name: p.name, qualification: p.qualification, registrationNo: p.registrationNo, experienceYears: p.experienceYears, gender: p.gender,
      languages: p.languages, about: p.about, photoUrl: null, clinicFeePaise: p.clinicFeePaise, videoFeePaise: p.videoFeePaise, freeFollowUpDays: p.freeFollowUpDays,
      status: p.status, rating: p.ratingCount ? p.ratingAvg : null, ratingCount: p.ratingCount,
      specialties: p.specialtyIds.map((id) => S.specialties.find((s) => s.id === id)!).map((s) => ({ id: s.id, name: s.name, slug: s.slug })),
      modes: [...new Set(p.schedules.map((s) => s.mode))], nextSlotAt: nextSlot(p)?.startsAt ?? null,
      hospital: { ...mini(h.id), lat: h.lat, lng: h.lng, branches: [{ ...h.branch }] },
      reviews: [{ rating: 5, text: 'Listened patiently and explained everything.', by: 'Anu', at: at(-6 * 24 * 60) }],
    } satisfies W.WProvider;
  }, false);
  on('GET', '/providers/:id/slots', (c) => {
    const p = provider(c.params.id);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c.query.date ?? '')) fail(400, 'validation_error', 'Use YYYY-MM-DD', { field: 'date' });
    const mode = (c.query.mode ?? 'clinic') as 'clinic' | 'video';
    return { date: c.query.date, slots: providerSlots(p, c.query.date, mode).map((s) => slotWire(s, mode, mode === 'clinic' ? hospital(p.hospitalId).branch.id : null)) } satisfies W.WSlots;
  }, false);
  on('GET', '/labs/tests', (c) => {
    const q = (c.query.q ?? '').toLowerCase();
    const items = S.labTests.filter((t) => !q || [t.name, t.code, ...t.includes].join(' ').toLowerCase().includes(q))
      .sort((a, b) => Number(!!b.isPackage) - Number(!!a.isPackage) || a.name.localeCompare(b.name)).map(labWire);
    return page(items, c);
  }, false);
  on('GET', '/labs/tests/:id', (c) => labWire(S.labTests.find((x) => x.id === c.params.id) ?? fail(404, 'not_found', 'Lab test not found')), false);
  on('GET', '/labs/tests/:id/slots', (c) => {
    const t = S.labTests.find((x) => x.id === c.params.id) ?? fail(404, 'not_found', 'Lab test not found');
    const mode = (c.query.mode ?? 'home') as 'home' | 'lab_visit';
    if (mode === 'home' && (!t!.homeCollection || (c.query.pincode && !/^68|^56/.test(c.query.pincode)))) return { date: c.query.date, served: false, slots: [] } satisfies W.WSlots;
    return { date: c.query.date, served: true, slots: labSlots(t!, c.query.date, mode).map((s) => slotWire(s, mode, null, 3)) } satisfies W.WSlots;
  }, false);

  // Bookings
  const withDefaults = (b: Partial<T.QuoteReq>): T.QuoteReq => ({ ...(b as T.QuoteReq), payMode: b.payMode ?? 'online' });
  on('POST', '/bookings/quote', (c) => {
    const req = withDefaults(c.body);
    const { q, hospitalId, durationMin, startsAt } = priceAndCheck(c, req);
    const slot = { startsAt: startsAt.toISOString(), endsAt: new Date(startsAt.getTime() + durationMin * 60_000).toISOString(), available: true };
    return { ...q, slot: slotWire(slot, req.mode, null), hospitalId } satisfies W.WQuote;
  });
  on('POST', '/bookings', (c) => {
    const b = withDefaults(c.body) as T.CreateBookingReq;
    const { q, hospitalId, durationMin, followUpOfId, startsAt } = priceAndCheck(c, b);
    assertSlotFree(b, startsAt);
    if (b.mode === 'home' && (!b.addressId || !db.addresses.some((a) => a.id === b.addressId && a.userId === c.userId))) fail(400, 'validation_error', 'Choose an address for home collection', { field: 'addressId' });
    const counter = ++counters[b.type];
    const code = CODE_PREFIX[b.type] + (b.type === 'diet' ? String(counter).padStart(4, '0') : String(counter));
    const startsConfirmed = q.freeFollowUp || b.payMode === 'at_clinic';
    const booking: S.MockBooking = {
      id: newId('bk'), code, type: b.type, mode: b.mode, status: startsConfirmed ? 'confirmed' : 'pending_payment', customerId: c.userId!, patientId: b.patientId, hospitalId,
      providerId: b.providerId ?? null, labTestIds: b.labTestIds ?? [], startsAt: startsAt.toISOString(), endsAt: new Date(startsAt.getTime() + durationMin * 60_000).toISOString(),
      addressId: b.addressId ?? null, payMode: b.payMode, feePaise: q.feePaise, platformFeePaise: q.platformFeePaise, discountPaise: q.discountPaise, totalPaise: q.totalPaise,
      notes: b.notes?.trim() || null, cancelReason: null, cancelledBy: null, followUpOfId, rescheduledFromId: null, rescheduledToId: null, rescheduleCount: 0,
      tokenNo: b.mode === 'clinic' ? 1 + (counter % 20) : null, videoRoomId: null,
      collectorName: null, collectorPhone: null, collectorEtaMin: null, createdAt: now().toISOString(), reviewed: false,
    };
    db.bookings.push(booking);
    db.events.push({ id: newId('ev'), bookingId: booking.id, from: null, to: booking.status, actorRole: 'customer', reason: null, at: now().toISOString() });
    let payment: W.WBookingCreate['payment'] = null;
    if (!startsConfirmed) {
      const orderId = `order_${newId('rz')}`;
      db.payments.push({ id: newId('pay'), bookingId: booking.id, orderId, paymentId: null, status: 'created', amountPaise: q.totalPaise, method: null, capturedAt: null });
      payment = { razorpayOrderId: orderId, keyId: 'rzp_test_mock', amountPaise: q.totalPaise, currency: 'INR', mode: 'test' };
    } else {
      notify(c.userId!, 'booking_confirmed', 'Booking confirmed', `${bookingTitle(booking)}, ${fmtDay(booking.startsAt)} ${fmtTime(booking.startsAt)}.`, { bookingId: booking.id });
    }
    return { booking: bookingWire(booking), payment } satisfies W.WBookingCreate;
  });

  on('POST', '/payments/test/complete', (c) => {
    const { bookingId, outcome = 'captured', method = 'upi' } = c.body as { bookingId: string; outcome?: 'captured' | 'failed'; method?: string };
    const b = ownBooking(c, bookingId);
    const pay = [...db.payments].reverse().find((p) => p.bookingId === b.id) ?? fail(422, 'no_order', 'This booking has no payment order');
    const paymentId = `pay_test_${newId('t')}`;
    // Like the webhook: a late or repeated event leaves the booking alone.
    if (b.status === 'pending_payment') {
      if (outcome === 'failed') { pay!.status = 'failed'; transition(b, 'payment_failed', 'system', 'payment.failed'); }
      else {
        Object.assign(pay!, { status: 'captured', paymentId, method, capturedAt: now().toISOString() });
        transition(b, 'confirmed', 'system');
        notify(b.customerId, 'booking_confirmed', 'Booking confirmed', `${bookingTitle(b)}, ${fmtDay(b.startsAt)} ${fmtTime(b.startsAt)}. Details also sent on WhatsApp.`, { bookingId: b.id });
      }
    }
    return { ok: true, paymentId, bookingStatus: b.status } satisfies W.WTestComplete;
  });
  on('POST', '/payments/verify', (c) => {
    const pay = db.payments.find((p) => p.orderId === c.body?.razorpayOrderId) ?? fail(404, 'not_found', 'Order not found');
    return { ok: true, bookingId: pay!.bookingId };
  });

  on('GET', '/bookings', (c) => {
    const status = c.query.status ?? 'all';
    const n = now().getTime() - 6 * 3_600_000;
    const mine = db.bookings.filter((b) => b.customerId === c.userId && (!c.query.patientId || b.patientId === c.query.patientId));
    const isUp = (b: S.MockBooking) => UPCOMING.includes(b.status) && new Date(b.endsAt).getTime() >= n;
    const items = mine.filter((b) => (status === 'upcoming' ? isUp(b) : status === 'past' ? !isUp(b) : true))
      .sort((a, b) => (status === 'upcoming' ? a.startsAt.localeCompare(b.startsAt) : b.startsAt.localeCompare(a.startsAt)));
    return page(items.map((b) => bookingWire(b)), c);
  });
  on('GET', '/bookings/:id', (c) => detailWire(ownBooking(c, c.params.id)));

  on('POST', '/bookings/:id/cancel', (c) => {
    const b = ownBooking(c, c.params.id);
    const paid = db.payments.find((p) => p.bookingId === b.id && p.status === 'captured');
    const d = paid ? refundFor(b, new Date(b.startsAt), now(), 'patient') : { refundPaise: 0, percent: 0 as const, includesPlatformFee: false, rule: 'nothing_paid' };
    if (c.query.preview === '1' || c.query.preview === 'true') {
      return { preview: { ...d, paidPaise: paid ? b.totalPaise : 0, payMode: b.payMode, startsAt: b.startsAt } } satisfies W.WCancelPreview;
    }
    transition(b, 'cancelled_by_patient', 'customer', c.body?.reason ?? 'Cancelled by patient');
    b.cancelReason = c.body?.reason ?? 'Cancelled by patient';
    b.cancelledBy = 'patient';
    if (paid && d.refundPaise > 0) {
      paid.status = d.refundPaise >= paid.amountPaise ? 'refunded' : 'partially_refunded';
      db.refunds.push({ id: newId('rf'), paymentId: paid.id, bookingId: b.id, amountPaise: d.refundPaise, reason: d.rule, status: 'pending', utr: null, createdAt: now().toISOString() });
    }
    notify(b.customerId, 'general', 'Booking cancelled', d.refundPaise > 0 ? `${rupees(d.refundPaise)} will reach your account in 3 to 5 working days.` : `${b.code} is cancelled.`, { bookingId: b.id });
    return { booking: bookingWire(b), refundPaise: db.refunds.filter((r) => r.bookingId === b.id).reduce((a, r) => a + r.amountPaise, 0) } satisfies W.WCancel;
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
      rescheduledFromId: old.id, rescheduledToId: null, rescheduleCount: old.rescheduleCount + 1, createdAt: now().toISOString(), videoRoomId: null,
    };
    old.rescheduledToId = nb.id;
    db.bookings.push(nb);
    db.events.push({ id: newId('ev'), bookingId: nb.id, from: null, to: 'confirmed', actorRole: 'customer', reason: `rescheduled from ${old.code}`, at: now().toISOString() });
    const pay = db.payments.find((p) => p.bookingId === old.id);
    if (pay) pay.bookingId = nb.id;
    notify(nb.customerId, 'booking_confirmed', 'Booking rescheduled', `${bookingTitle(nb)}, now ${fmtDay(nb.startsAt)} ${fmtTime(nb.startsAt)}.`, { bookingId: nb.id });
    return { booking: bookingWire(nb) };
  });

  on('POST', '/bookings/:id/review', (c) => {
    const b = ownBooking(c, c.params.id);
    if (b.status !== 'completed' && b.status !== 'report_ready') fail(422, 'not_completed', 'You can review after the visit is complete');
    if (b.reviewed) fail(409, 'already_reviewed', 'You already reviewed this booking');
    const r = Number(c.body?.rating);
    if (!(r >= 1 && r <= 5)) fail(400, 'validation_error', 'Pick 1 to 5 stars', { field: 'rating' });
    b.reviewed = true;
    return { id: newId('rv'), rating: r, text: c.body?.text ?? null };
  });

  on('GET', '/bookings/:id/video-token', (c) => {
    const b = ownBooking(c, c.params.id);
    if (b.mode !== 'video') fail(422, 'not_video', 'This is not a video booking');
    if (!['confirmed', 'waiting_room', 'in_call'].includes(b.status)) fail(422, 'room_closed', 'The video room is not open for this booking');
    const opensAt = new Date(new Date(b.startsAt).getTime() - 10 * 60_000);
    if (now().getTime() < opensAt.getTime()) fail(425, 'too_early', 'The room opens 10 minutes before your time', { opensAt: opensAt.toISOString() });
    if (b.status === 'confirmed') transition(b, 'waiting_room', 'customer', 'customer joined');
    if (!b.videoRoomId) b.videoRoomId = `room_${b.code}`;
    return { roomId: b.videoRoomId, token: `vt_${newId('t')}`, url: null, expiresAt: new Date(new Date(b.endsAt).getTime() + 30 * 60_000).toISOString(), role: 'guest' } satisfies W.WVideoToken;
  });

  // Reports, prescriptions
  on('GET', '/reports', (c) => {
    const mine = db.patients.filter((p) => p.ownerUserId === c.userId).map((p) => p.id);
    const pid = c.query.patientId;
    if (pid && !mine.includes(pid)) fail(404, 'not_found', 'Patient not found');
    const want = (patientId: string) => (pid ? patientId === pid : mine.includes(patientId));
    const items: W.WReport[] = [];
    for (const r of db.reports.filter((x) => want(x.patientId) && x.status === 'ready')) {
      const b = db.bookings.find((x) => x.id === r.bookingId)!;
      items.push({ id: r.id, kind: 'lab_report', patientId: r.patientId, title: bookingTitle(b), source: hospital(b.hospitalId).name, bookingCode: b.code, date: r.releasedAt ?? b.startsAt, summary: r.summary ? { inRange: r.summary.inRange, flagged: r.summary.flagged } : null, hasFile: true });
    }
    for (const rx of db.prescriptions) {
      const b = db.bookings.find((x) => x.id === rx.bookingId)!;
      if (!want(b.patientId)) continue;
      items.push({ id: rx.id, kind: 'prescription', patientId: b.patientId, title: rx.diagnosis, source: provider(b.providerId!).name, bookingCode: b.code, date: rx.signedAt, summary: { medicines: rx.medicines.length, followUpInDays: rx.followUpInDays }, hasFile: true });
    }
    items.sort((a, b) => b.date.localeCompare(a.date));
    return { items, nextCursor: null };
  });
  on('GET', '/reports/:id/file', (c) => {
    const r = db.reports.find((x) => x.id === c.params.id && x.status === 'ready') ?? db.prescriptions.find((x) => x.id === c.params.id) ?? fail(404, 'not_found', 'Report not found');
    void r;
    return { url: `https://files.urbanhealth.in/mock/${c.params.id}.pdf?sig=mock`, expiresInSec: 300 } satisfies W.WFileUrl;
  });
  on('GET', '/prescriptions/:id', (c) => {
    const rx = db.prescriptions.find((x) => x.id === c.params.id) ?? fail(404, 'not_found', 'Prescription not found');
    const b = ownBooking(c, rx!.bookingId);
    const p = provider(b.providerId!);
    const pt = db.patients.find((x) => x.id === b.patientId)!;
    return {
      id: rx!.id, bookingId: b.id, bookingCode: b.code, diagnosis: rx!.diagnosis, medicines: rx!.medicines.map((m) => ({ ...m, days: m.days ?? 0, notes: m.notes ?? undefined })),
      advice: rx!.advice, tests: rx!.tests, followUpInDays: rx!.followUpInDays, signedAt: rx!.signedAt, hasPdf: true,
      provider: { id: p.id, name: p.name, qualification: p.qualification, registrationNo: p.registrationNo }, hospital: mini(b.hospitalId),
      patient: { id: pt.id, name: pt.name, gender: pt.gender ?? null, dob: pt.dob ?? null },
    } satisfies W.WPrescription;
  });

  // Notifications, devices
  on('GET', '/notifications', (c) => {
    const mine = db.notifications.filter((n) => n.userId === c.userId);
    return { ...page(mine.map((n): W.WNotification => ({ id: n.id, kind: n.kind, title: n.title, body: n.body, data: n.data, readAt: n.readAt, createdAt: n.sentAt })), c), unread: mine.filter((n) => !n.readAt).length } satisfies W.WNotifications;
  });
  on('POST', '/notifications/read', (c) => {
    const ids: string[] = c.body?.ids ?? [];
    let updated = 0;
    for (const n of db.notifications) if (n.userId === c.userId && !n.readAt && (c.body?.all || ids.includes(n.id))) { n.readAt = now().toISOString(); updated++; }
    return { ok: true, updated };
  });
  on('POST', '/devices', (c) => { db.devices.push({ userId: c.userId!, expoToken: c.body.expoToken }); return { ok: true }; });

  // Diet
  const videoWire = (v: T.DietVideo): W.WDietVideo => ({ id: v.id, title: v.title, dishName: v.dishName, region: v.region, dietTags: v.dietTags, youtubeId: v.youtubeId, youtubeUrl: `https://www.youtube.com/watch?v=${v.youtubeId}`, thumbnailUrl: `https://i.ytimg.com/vi/${v.youtubeId}/hqdefault.jpg`, durationSec: v.durationSec, steps: v.steps, published: true });
  on('GET', '/diet/preferences', (c) => ({ preferences: db.dietPrefs.get(c.userId!) ?? null }));
  on('PUT', '/diet/preferences', (c) => {
    const p = c.body as T.DietPreference;
    if (!p.goal || !p.type) fail(400, 'validation_error', 'Pick a goal and what you eat');
    db.dietPrefs.set(c.userId!, { ...p, allergies: p.allergies ?? [], mealsPerDay: p.mealsPerDay ?? 3 });
    return { preferences: db.dietPrefs.get(c.userId!) };
  });
  // No dietitian has written a plan for the seed user: the app builds the sample week from videos.
  on('GET', '/diet/plan', () => ({ plan: null }));
  on('GET', '/diet/videos', (c) => {
    const q = (c.query.q ?? '').toLowerCase();
    const tag = c.query.tag;
    const items = S.dietVideos.filter((v) => (!q || `${v.title} ${v.dishName} ${v.region}`.toLowerCase().includes(q)) && (!tag || v.dietTags.includes(tag) || (tag === 'egg' || tag === 'nonveg' ? v.dietTags.includes('veg') : false)));
    return page(items.map(videoWire), c);
  }, false);
  on('GET', '/diet/videos/:id', (c) => videoWire(S.dietVideos.find((v) => v.id === c.params.id) ?? fail(404, 'not_found', 'Video not found')), false);

  // Support (rules-based stand-in for the API's Claude SupportAgent)
  type MockThread = W.WThread & { userId: string; messages: W.WSupportMessage[] };
  function runBot(userId: string, th: MockThread, body: string): { reply: string; handoff: boolean } {
    const add = (from: W.WSupportMessage['from'], text: string) => th.messages.push({ id: newId('msg'), from, body: text, at: now().toISOString() });
    const text = body.toLowerCase();
    let reply = 'I can help with bookings, payments, refunds and reports. What do you need?';
    let handoff = false;
    if (/talk to (a )?(person|human|someone)|agent|call me/.test(text)) { reply = 'Sure. I have passed your chat to our team.'; handoff = true; }
    else if (/medicine|dose|tablet|symptom|pain|fever|should i take/.test(text)) reply = "I can't give medical advice. I can book a doctor for you, or connect you to a person.";
    else if (/refund/.test(text)) {
      const ref = [...db.refunds].reverse().find((r) => db.bookings.find((b) => b.id === r.bookingId)?.customerId === userId);
      if (!ref) reply = "I couldn't find a refund on your account. Which booking is this about?";
      else {
        const b = db.bookings.find((x) => x.id === ref.bookingId)!;
        reply = ref.status === 'processed'
          ? `I found it. ${rupees(ref.amountPaise)} for booking ${b.code} was refunded on ${fmtDay(ref.createdAt)}${ref.utr ? ` (ref. ${ref.utr})` : ''}. Banks usually take 5 to 7 working days.`
          : `Your refund of ${rupees(ref.amountPaise)} for booking ${b.code} is being processed. It usually reaches you in 3 to 5 working days.`;
      }
    } else if (/reschedul|change (the )?time/.test(text)) {
      const up = db.bookings.filter((b) => b.customerId === userId && !TERMINAL.includes(b.status)).sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0];
      reply = up ? `You can pick a new time from the booking page. Your next booking is ${up.code} on ${fmtDay(up.startsAt)} at ${fmtTime(up.startsAt)}.` : "You don't have an upcoming booking to reschedule.";
    }
    add('bot', reply);
    if (handoff) { th.status = 'waiting_human'; th.priority = 1; add('system', 'Handed to a person: requested'); }
    th.updatedAt = now().toISOString();
    return { reply, handoff };
  }
  const threadOf = (c: Ctx, id: string) => (db.threads.find((t) => t.id === id && t.userId === c.userId) as MockThread | undefined) ?? fail(404, 'not_found', 'Thread not found');
  const threadDto = ({ userId: _u, ...t }: MockThread): W.WThread => ({ ...t, messages: t.messages.filter((m) => m.from !== 'system') });
  on('POST', '/support/threads', (c) => {
    const message = String(c.body?.message ?? '').trim();
    if (!message) fail(400, 'validation_error', 'Type a message', { field: 'message' });
    if (c.body?.bookingId) ownBooking(c, c.body.bookingId);
    const th: MockThread = { id: newId('th'), userId: c.userId!, status: 'bot', bookingId: c.body?.bookingId ?? null, subject: message.slice(0, 80), priority: 0, assignedTo: null, createdAt: now().toISOString(), updatedAt: now().toISOString(), messages: [] };
    th.messages.push({ id: newId('msg'), from: 'user', body: message, at: now().toISOString() });
    db.threads.push(th);
    runBot(c.userId!, th, message);
    return threadDto(th);
  });
  on('GET', '/support/threads/:id', (c) => threadDto(threadOf(c, c.params.id) as MockThread));
  on('POST', '/support/threads/:id/messages', (c) => {
    const th = threadOf(c, c.params.id) as MockThread;
    const body = String(c.body?.body ?? '').trim();
    if (!body) fail(400, 'validation_error', 'Type a message', { field: 'body' });
    if (th.status === 'resolved') th.status = 'bot';
    th.messages.push({ id: newId('msg'), from: 'user', body, at: now().toISOString() });
    const bot = th.status === 'bot' ? runBot(c.userId!, th, body) : null;
    return { thread: threadDto(th), bot } satisfies W.WThreadReply;
  });

  // ── Contract guard: the mock accepts and returns exactly what services/api does ──
  // Request bodies/queries are checked STRICTLY (unknown keys rejected) against the API's own zod schemas from
  // @uh/shared, so a wrong field name in the app fails here instead of only against the real server.
  type Schema = { safeParse: (v: unknown) => { success: true; data: unknown } | { success: false; error: { issues: { path: (string | number)[]; message: string }[] } } };
  const strict = (s: unknown): Schema => (typeof (s as { strict?: unknown }).strict === 'function' ? (s as { strict: () => Schema }).strict() : (s as Schema));
  const strictPartial = (s: unknown): Schema => strict((s as { partial: () => unknown }).partial());
  const bodySchemas: Record<string, Schema> = {
    'POST /auth/otp/send': strict(OtpSendBody), 'POST /auth/otp/verify': strict(OtpVerifyBody), 'POST /auth/refresh': strict(RefreshBody), 'POST /auth/logout': strict(RefreshBody),
    'PATCH /me': strict(MePatch), 'PUT /me/consents': strict(ConsentsBody),
    'POST /patients': strict(PatientBody), 'PATCH /patients/:id': strictPartial(PatientBody), 'POST /addresses': strict(AddressBody), 'PATCH /addresses/:id': strictPartial(AddressBody),
    'POST /bookings/quote': strict(BookingBody), 'POST /bookings': strict(BookingBody), 'POST /bookings/:id/cancel': strict(CancelBody), 'POST /bookings/:id/reschedule': strict(RescheduleBody),
    'POST /bookings/:id/review': strict(ReviewBody), 'POST /payments/test/complete': strict(PaymentTestCompleteBody), 'POST /payments/verify': strict(PaymentVerifyBody),
    'POST /devices': strict(DeviceBody), 'POST /notifications/read': strict(NotificationsReadBody), 'PUT /diet/preferences': strict(DietPreferenceBody),
    'POST /support/threads': strict(SupportThreadBody), 'POST /support/threads/:id/messages': strict(SupportMessageBody),
  };
  const querySchemas: Record<string, Schema> = { 'GET /search': strict(SearchQuery) };
  // BookingDTO plus the document ids GET /v1/bookings is gaining (nullable, optional until the API ships them).
  const BookingListItem = BookingDTO.extend({ prescriptionId: z.string().nullable().optional(), dietPlanId: z.string().nullable().optional(), labReportId: z.string().nullable().optional() });
  // Responses are checked against the DTO schemas the API itself declares.
  const responseSchemas: Record<string, Schema> = {
    'POST /auth/otp/send': strict(OtpSendResponse), 'POST /auth/otp/verify': strict(AuthResponse), 'POST /auth/refresh': strict(AuthResponse), 'PATCH /me': strict(UserDTO),
    'GET /providers/:id/slots': strict(z.object({ date: z.string(), slots: z.array(SlotDTO) })), 'POST /bookings/quote': strict(QuoteDTO),
    'POST /bookings': strict(z.object({ booking: BookingListItem.strict(), payment: BookingCreateResponse.shape.payment })), 'GET /bookings': strict(z.object({ items: z.array(BookingListItem.strict()), nextCursor: z.string().nullable() })),
  };
  const previewSchema = strict(z.object({ preview: RefundPreview }));
  const guard = (s: Schema | undefined, v: unknown, status: number, code: string) => {
    if (!s) return v;
    const r = s.safeParse(v);
    if (r.success) return r.data;
    const i = r.error.issues[0];
    return fail(status, code, `${i.path.join('.') || 'body'}: ${i.message}`, { field: String(i.path[0] ?? '') || undefined });
  };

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
        const key = `${m} ${pattern}`;
        const query = Object.fromEntries(Object.entries(req.query ?? {}).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, String(v)]));
        guard(querySchemas[key], query, 400, 'validation_error');
        const reqBody = m === 'GET' || m === 'DELETE' ? (req.body ?? {}) : guard(bodySchemas[key], req.body ?? {}, 400, 'validation_error');
        let body = h({ req, params, query, body: reqBody ?? {}, userId, now: now() });
        body = guard(key === 'POST /bookings/:id/cancel' && query.preview ? previewSchema : responseSchemas[key], body, 500, 'mock_contract_violation');
        const res = { status: 200, body: JSON.parse(JSON.stringify(body ?? null)) };
        if (idemScope) db.idempotency.set(idemScope, res);
        return res;
      }
      fail(404, 'route_not_found', `No mock route for ${req.method} ${path}${buildQueryString(req.query)}`);
    } catch (e) {
      if (e instanceof HttpError) {
        const { field, ...details } = e.extra as { field?: string };
        return { status: e.status, body: { error: { code: e.code, message: e.message, ...(field ? { field } : {}), ...(Object.keys(details).length ? { details } : {}) } } };
      }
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
