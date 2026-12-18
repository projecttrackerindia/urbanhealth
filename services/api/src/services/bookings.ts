import { quote as moneyQuote, refundFor, CODE_PREFIX, DEFAULTS, type BookingType, type BookingMode, type Quote } from '@uh/shared';
import type { Booking, Prisma } from '@prisma/client';
import { prisma, type Tx } from '../db.js';
import { deps } from '../deps.js';
import { AppError, badRequest, conflict, forbidden, notFound, unprocessable } from '../lib/errors.js';
import { withTx, type Effects } from '../lib/effects.js';
import type { Actor } from '../lib/auth.js';
import { clock } from '../lib/clock.js';
import { istDate, istDayBounds, istWeekday } from '../lib/time.js';
import { getSetting, refundWindows } from './settings.js';
import { labSlotKey, labSlots, providerSlotKey, providerSlots, invalidateSlots, LIVE_STATUSES, type Slot } from './slots.js';
import { transition, applySideEffects } from './transition.js';
import { recordCapture } from './ledger.js';

export type BookingInput = {
  type: BookingType;
  mode: BookingMode;
  patientId: string;
  providerId?: string;
  labTestIds?: string[];
  hospitalId?: string;
  startsAt: string;
  addressId?: string;
  payMode: 'online' | 'at_clinic';
  notes?: string;
};

type Resolved = {
  hospitalId: string;
  providerId: string | null;
  branchId: string | null;
  feePaise: number;
  slot: Slot;
  slotKey: string;
  freeFollowUpOf: string | null;
  labTestIds: string[];
};

async function findSlot(i: BookingInput, startsAt: Date, db: Tx | typeof prisma): Promise<{ slot: Slot; key: string; hospitalId: string; providerId: string | null; fee: number; labTestIds: string[] }> {
  const date = istDate(startsAt);
  if (i.type === 'lab') {
    if (i.mode !== 'home' && i.mode !== 'lab_visit') throw badRequest('invalid_mode', 'Lab bookings are home or lab_visit', 'mode');
    const ids = [...new Set(i.labTestIds ?? [])];
    if (!ids.length) throw badRequest('tests_required', 'Pick at least one test', 'labTestIds');
    const tests = await db.labTest.findMany({ where: { id: { in: ids }, active: true }, include: { hospital: true } });
    if (tests.length !== ids.length) throw notFound('Lab test');
    const hospitalId = tests[0]!.hospitalId;
    if (tests.some((t) => t.hospitalId !== hospitalId)) throw badRequest('mixed_labs', 'All tests must be from the same lab', 'labTestIds');
    if (tests[0]!.hospital.status !== 'live') throw unprocessable('lab_unavailable', 'This lab is not taking bookings');
    if (i.mode === 'home' && tests.some((t) => !t.homeCollection)) throw unprocessable('no_home_collection', 'One of these tests needs a lab visit', 'mode');
    const slots = await labSlots(hospitalId, date, i.mode, { fresh: true, db });
    const slot = slots.find((s) => s.startsAt === startsAt.toISOString());
    if (!slot) throw unprocessable('slot_unavailable', 'That time is not a bookable slot', 'startsAt');
    return { slot, key: labSlotKey(hospitalId, i.mode, startsAt), hospitalId, providerId: null, fee: tests.reduce((s, t) => s + t.priceP, 0), labTestIds: ids };
  }
  if (i.mode !== 'clinic' && i.mode !== 'video') throw badRequest('invalid_mode', 'Consultations are clinic or video', 'mode');
  if (!i.providerId) throw badRequest('provider_required', 'Pick a doctor or dietitian', 'providerId');
  const p = await db.provider.findUnique({ where: { id: i.providerId }, include: { hospital: true } });
  if (!p || p.status === 'inactive') throw notFound('Provider');
  if ((i.type === 'diet') !== (p.kind === 'dietitian')) throw badRequest('type_mismatch', 'Booking type does not match the provider', 'type');
  if (p.hospital.status !== 'live') throw unprocessable('provider_unavailable', 'This clinic is not taking bookings');
  const slots = await providerSlots(p.id, date, i.mode, { fresh: true, db });
  const slot = slots.find((s) => s.startsAt === startsAt.toISOString());
  if (!slot) throw unprocessable('slot_unavailable', 'That time is not a bookable slot', 'startsAt');
  return { slot, key: providerSlotKey(p.id, startsAt), hospitalId: p.hospitalId, providerId: p.id, fee: i.mode === 'video' ? p.videoFeePaise : p.clinicFeePaise, labTestIds: [] };
}

/** Free follow-up: same provider, same patient, within freeFollowUpDays of a completed visit. */
async function freeFollowUpOf(db: Tx | typeof prisma, providerId: string | null, patientId: string, startsAt: Date) {
  if (!providerId) return null;
  const p = await db.provider.findUniqueOrThrow({ where: { id: providerId }, select: { freeFollowUpDays: true } });
  if (!p.freeFollowUpDays) return null;
  const prev = await db.booking.findFirst({
    where: { providerId, patientId, status: 'completed', followUpOfId: null, startsAt: { lt: startsAt, gte: new Date(startsAt.getTime() - p.freeFollowUpDays * 86_400_000) } },
    orderBy: { startsAt: 'desc' },
  });
  if (!prev) return null;
  // One free follow-up per visit.
  const used = await db.booking.count({ where: { followUpOfId: prev.id, status: { in: [...LIVE_STATUSES] } } });
  return used ? null : prev.id;
}

async function resolve(i: BookingInput, db: Tx | typeof prisma = prisma): Promise<Resolved> {
  const startsAt = new Date(i.startsAt);
  if (Number.isNaN(startsAt.getTime())) throw badRequest('invalid_time', 'startsAt must be an ISO time', 'startsAt');
  if (startsAt <= clock.now()) throw unprocessable('slot_in_past', 'That time has passed', 'startsAt');
  const f = await findSlot(i, startsAt, db);
  const followUp = await freeFollowUpOf(db, f.providerId, i.patientId, startsAt);
  return { hospitalId: f.hospitalId, providerId: f.providerId, branchId: f.slot.branchId, feePaise: f.fee, slot: f.slot, slotKey: f.key, freeFollowUpOf: followUp, labTestIds: f.labTestIds };
}

function payModeAllowed(i: BookingInput) {
  if (i.payMode === 'at_clinic' && i.mode !== 'clinic' && i.mode !== 'lab_visit') throw unprocessable('pay_at_clinic_not_allowed', 'Pay at clinic is only for clinic and lab visits', 'payMode');
}

export async function quoteBooking(customerId: string, i: BookingInput): Promise<Quote & { slot: Slot; hospitalId: string }> {
  payModeAllowed(i);
  await assertPatient(customerId, i.patientId);
  const r = await resolve(i);
  const platformFeePaise = await getSetting('platform_fee_paise');
  const q = moneyQuote(r.feePaise, { payMode: i.payMode, freeFollowUp: !!r.freeFollowUpOf, platformFeePaise });
  return { ...q, slot: r.slot, hospitalId: r.hospitalId };
}

export async function assertPatient(customerId: string, patientId: string, db: Tx | typeof prisma = prisma) {
  const p = await db.patient.findUnique({ where: { id: patientId } });
  if (!p || p.ownerUserId !== customerId || p.deletedAt) throw notFound('Patient');
  return p;
}

async function nextCode(tx: Tx, type: BookingType) {
  const seq = type === 'doctor' ? 'booking_code_doctor_seq' : type === 'lab' ? 'booking_code_lab_seq' : 'booking_code_diet_seq';
  const rows = await tx.$queryRawUnsafe<{ n: bigint }[]>(`SELECT nextval('${seq}') AS n`);
  const n = Number(rows[0]!.n);
  return `${CODE_PREFIX[type]}${type === 'diet' ? String(n).padStart(4, '0') : n}`;
}

/** Insert under an advisory lock on the slot key, re-checking capacity inside the transaction (CONTRACT §9). */
async function insertBooking(tx: Tx, fx: Effects, customerId: string, i: BookingInput, r: Resolved, q: Quote, a: Actor, extra: Partial<Prisma.BookingUncheckedCreateInput> = {}) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${r.slotKey}, 0))`;
  const taken = await tx.booking.count({ where: { slotKey: r.slotKey, status: { in: [...LIVE_STATUSES] } } });
  if (taken >= r.slot.capacity) throw conflict('slot_full', 'Sorry, that slot was just taken. Please pick another time.');
  const startsAt = new Date(r.slot.startsAt);
  let tokenNo: number | null = null;
  if (i.mode === 'clinic' && r.providerId) tokenNo = await nextToken(tx, r.providerId, startsAt);
  const immediate = q.totalPaise === 0 || i.payMode === 'at_clinic';
  const status = immediate ? 'confirmed' : 'pending_payment';
  const booking = await tx.booking.create({
    data: {
      code: await nextCode(tx, i.type),
      type: i.type,
      mode: i.mode,
      patientId: i.patientId,
      customerId,
      hospitalId: r.hospitalId,
      branchId: r.branchId,
      providerId: r.providerId,
      labTestIds: r.labTestIds,
      startsAt,
      endsAt: new Date(r.slot.endsAt),
      addressId: i.addressId ?? null,
      status,
      payMode: i.payMode,
      feePaise: q.feePaise,
      platformFeePaise: q.platformFeePaise,
      discountPaise: q.discountPaise,
      totalPaise: q.totalPaise,
      notes: i.notes ?? null,
      followUpOfId: r.freeFollowUpOf,
      tokenNo,
      slotKey: r.slotKey,
      slotExclusive: r.slot.capacity === 1,
      ...extra,
    },
  });
  const reason = extra.rescheduledFromId ? 'rescheduled' : q.totalPaise === 0 ? 'free booking' : i.payMode === 'at_clinic' ? 'pay at clinic' : 'created';
  await tx.bookingEvent.create({ data: { bookingId: booking.id, from: null, to: status, actorUserId: a.userId, actorRole: a.role, reason, at: clock.now() } });
  if (immediate) await applySideEffects(tx, fx, booking, booking, a, {});
  const out = await tx.booking.findUniqueOrThrow({ where: { id: booking.id } });

  // Consent on: the provider may see this patient's reports (ShareGrant).
  if (r.providerId) {
    const owner = await tx.user.findUniqueOrThrow({ where: { id: customerId }, select: { shareReportsConsent: true } });
    if (owner.shareReportsConsent) {
      await tx.shareGrant.upsert({
        where: { patientId_providerId_scope: { patientId: i.patientId, providerId: r.providerId, scope: 'reports' } },
        create: { patientId: i.patientId, providerId: r.providerId },
        update: { expiresAt: null },
      });
    }
  }
  fx.add(() => invalidateSlots({ providerId: r.providerId, hospitalId: i.type === 'lab' ? r.hospitalId : null }));
  return out;
}

export async function createBooking(a: Actor, customerId: string, i: BookingInput, extra: Partial<Prisma.BookingUncheckedCreateInput> = {}) {
  payModeAllowed(i);
  await assertPatient(customerId, i.patientId);
  if (i.mode === 'home') {
    if (!i.addressId) throw badRequest('address_required', 'Home collection needs an address', 'addressId');
    const addr = await prisma.address.findUnique({ where: { id: i.addressId } });
    if (!addr || addr.userId !== customerId || addr.deletedAt) throw notFound('Address');
  }
  const platformFeePaise = await getSetting('platform_fee_paise');
  const booking = await withTx(async (tx, fx) => {
    const r = await resolve(i, tx);
    if (i.mode === 'home') {
      const h = await tx.hospital.findUniqueOrThrow({ where: { id: r.hospitalId }, select: { homePincodes: true } });
      const addr = await tx.address.findUniqueOrThrow({ where: { id: i.addressId! } });
      if (h.homePincodes.length && !h.homePincodes.includes(addr.pincode)) throw unprocessable('pincode_not_served', 'Home collection is not available at this pincode', 'addressId');
    }
    const q = moneyQuote(r.feePaise, { payMode: i.payMode, freeFollowUp: !!r.freeFollowUpOf, platformFeePaise });
    try {
      return await insertBooking(tx, fx, customerId, i, r, q, a, extra);
    } catch (e: any) {
      if (e?.code === 'P2002') throw conflict('slot_full', 'Sorry, that slot was just taken. Please pick another time.');
      throw e;
    }
  });

  let payment: { razorpayOrderId: string; keyId: string; amountPaise: number; currency: 'INR'; mode: 'test' | 'live' } | null = null;
  if (booking.status === 'pending_payment') {
    try {
      const o = await deps().gateway.createOrder({ amountPaise: booking.totalPaise, receipt: booking.code, notes: { bookingId: booking.id } });
      await prisma.payment.create({ data: { bookingId: booking.id, orderId: o.orderId, amountPaise: booking.totalPaise } });
      payment = { razorpayOrderId: o.orderId, keyId: deps().gateway.keyId, amountPaise: booking.totalPaise, currency: 'INR', mode: deps().gateway.mode };
    } catch (e) {
      await withTx((tx, fx) => transition(tx, fx, booking.id, 'payment_failed', { userId: null, role: 'system', hospitalId: null }, { reason: 'order creation failed' }));
      throw new AppError(502, 'payment_gateway_error', 'Could not start the payment. Please try again.');
    }
  }
  return { booking: await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } }), payment };
}

/** Webhook: payment.captured. Idempotent. A capture on a dead booking is refunded in full. */
export async function onPaymentCaptured(p: { orderId: string; paymentId: string; amountPaise: number; method?: string | null }) {
  return withTx(async (tx, fx) => {
    const pay = await tx.payment.findUnique({ where: { orderId: p.orderId } });
    if (!pay) throw notFound('Payment');
    await tx.$queryRaw`SELECT id FROM "Payment" WHERE id = ${pay.id} FOR UPDATE`;
    const fresh = await tx.payment.findUniqueOrThrow({ where: { id: pay.id } });
    if (fresh.status !== 'created' && fresh.status !== 'authorized' && fresh.status !== 'failed') return { duplicate: true, bookingId: pay.bookingId };
    if (p.amountPaise !== fresh.amountPaise) throw badRequest('amount_mismatch', 'Captured amount does not match the order');
    await tx.payment.update({ where: { id: pay.id }, data: { status: 'captured', paymentId: p.paymentId, method: p.method ?? null, capturedAt: clock.now() } });
    const b = await tx.booking.findUniqueOrThrow({ where: { id: pay.bookingId }, include: { hospital: true } });
    await recordCapture(tx, b, b.hospital);
    const sys: Actor = { userId: null, role: 'system', hospitalId: null };
    if (b.status === 'pending_payment') {
      await transition(tx, fx, b.id, 'confirmed', sys, { reason: 'payment captured' });
      if (b.hospital.bankAccountRef) {
        const share = b.feePaise - b.discountPaise;
        const { partnerSplit } = await import('@uh/shared');
        const tdsBps = await getSetting('tds_bps', tx);
        const net = partnerSplit(share, { commissionBps: b.hospital.commissionBps, tdsBps }).partnerNet;
        const account = b.hospital.bankAccountRef;
        fx.add(async () => {
          const t = await deps().gateway.createTransfer({ paymentId: p.paymentId, account, amountPaise: net, onHold: true });
          await prisma.payment.update({ where: { id: pay.id }, data: { transferId: t.transferId, transferOnHold: true } });
        });
      }
    } else {
      // Late capture (expired or cancelled booking): give it all back.
      const { createRefund } = await import('./refunds.js');
      await createRefund(tx, fx, b, { amountPaise: fresh.amountPaise, reason: 'payment after booking closed', rule: 'late_capture', actor: sys });
    }
    return { duplicate: false, bookingId: b.id };
  });
}

export async function onPaymentFailed(p: { orderId: string; paymentId?: string | null; reason?: string }) {
  return withTx(async (tx, fx) => {
    const pay = await tx.payment.findUnique({ where: { orderId: p.orderId } });
    if (!pay) throw notFound('Payment');
    if (pay.status !== 'created' && pay.status !== 'authorized') return { duplicate: true, bookingId: pay.bookingId };
    await tx.payment.update({ where: { id: pay.id }, data: { status: 'failed', paymentId: p.paymentId ?? null } });
    const b = await tx.booking.findUniqueOrThrow({ where: { id: pay.bookingId } });
    if (b.status === 'pending_payment') await transition(tx, fx, b.id, 'payment_failed', { userId: null, role: 'system', hospitalId: null }, { reason: p.reason ?? 'payment failed' });
    return { duplicate: false, bookingId: b.id };
  });
}

export async function cancelPreview(b: Booking, by: 'patient' | 'clinic' | 'urban_health' = 'patient') {
  const { refundable } = await import('./refunds.js');
  const r = await refundable(prisma, b.id);
  const policy = refundFor(b, b.startsAt, clock.now(), by, await refundWindows());
  const paid = r.payment ? r.payment.amountPaise : 0;
  const refundPaise = r.payment ? Math.min(policy.refundPaise, r.refundablePaise) : 0;
  return { ...policy, refundPaise, paidPaise: paid, payMode: b.payMode, startsAt: b.startsAt.toISOString() };
}

/** Reschedule: close the old booking as `rescheduled` and create a new one; payment and ledger move over. */
export async function reschedule(a: Actor, bookingId: string, startsAt: string, opts: { free?: boolean } = {}) {
  const old = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId } });
  if (a.role === 'customer') {
    const hours = (old.startsAt.getTime() - clock.now().getTime()) / 3_600_000;
    const limit = await getSetting('free_reschedule_hours');
    if (old.rescheduleCount >= 1) throw unprocessable('reschedule_limit', 'A booking can be rescheduled for free only once');
    if (hours < limit) throw unprocessable('reschedule_too_late', `Rescheduling closes ${limit} hours before the start`);
  }
  const input: BookingInput = {
    type: old.type, mode: old.mode, patientId: old.patientId, providerId: old.providerId ?? undefined,
    labTestIds: old.labTestIds, startsAt, addressId: old.addressId ?? undefined, payMode: old.payMode, notes: old.notes ?? undefined,
  };
  return withTx(async (tx, fx) => {
    const r = await resolve(input, tx);
    if (r.providerId !== old.providerId || r.hospitalId !== old.hospitalId) throw badRequest('invalid_reschedule', 'Reschedule keeps the same provider');
    const moved = await transition(tx, fx, old.id, 'rescheduled', a, { reason: `moved to ${startsAt}` });
    const q: Quote = { feePaise: old.feePaise, platformFeePaise: old.platformFeePaise, discountPaise: old.discountPaise, totalPaise: old.totalPaise, freeFollowUp: false };
    let nb: Booking;
    try {
      nb = await insertBooking(tx, fx, old.customerId, input, { ...r, freeFollowUpOf: old.followUpOfId }, { ...q, totalPaise: 0 }, a, {
        rescheduledFromId: old.id,
        rescheduleCount: old.rescheduleCount + 1,
        feePaise: old.feePaise, platformFeePaise: old.platformFeePaise, discountPaise: old.discountPaise, totalPaise: old.totalPaise,
        paidAtClinic: old.paidAtClinic,
      });
    } catch (e: any) {
      if (e?.code === 'P2002') throw conflict('slot_full', 'Sorry, that slot was just taken.');
      throw e;
    }
    // Carry the money: the payment and ledger now belong to the new booking.
    await tx.payment.updateMany({ where: { bookingId: old.id }, data: { bookingId: nb.id } });
    await tx.$executeRaw`UPDATE "LedgerEntry" SET "bookingId" = ${nb.id} WHERE "bookingId" = ${old.id}`;
    await tx.refund.updateMany({ where: { bookingId: old.id }, data: { bookingId: nb.id } });
    void moved;
    return tx.booking.findUniqueOrThrow({ where: { id: nb.id } });
  });
}

export function assertCustomerOwns(a: Actor, b: Booking) {
  if (b.customerId !== a.userId) throw notFound('Booking');
}

export { DEFAULTS, forbidden };

/** Next clinic token for a provider's day, under its own advisory lock so tokens never repeat. */
async function nextToken(tx: Tx, providerId: string, startsAt: Date) {
  const date = istDate(startsAt);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`token:${providerId}:${date}`}, 0))`;
  const { from, to } = istDayBounds(date);
  return (await tx.booking.count({ where: { providerId, startsAt: { gte: from, lt: to }, mode: 'clinic' } })) + 1;
}

/**
 * Front-desk overbooking: a walk-in added today even when the slot is full. Skips slot capacity, takes the next
 * token, is marked `isExtra`, and is paid at the clinic.
 */
export async function createExtraBooking(a: Actor, customerId: string, i: { providerId: string; patientId: string; startsAt?: string; notes?: string }) {
  const p = await prisma.provider.findUnique({ where: { id: i.providerId }, include: { hospital: true } });
  if (!p || p.status === 'inactive') throw notFound('Provider');
  if (p.hospital.status !== 'live') throw unprocessable('provider_unavailable', 'This clinic is not taking bookings');
  const now = clock.now();
  const startsAt = i.startsAt ? new Date(i.startsAt) : new Date(Math.ceil(now.getTime() / 60_000) * 60_000);
  if (Number.isNaN(startsAt.getTime()) || istDate(startsAt) !== istDate(now)) throw unprocessable('extra_today_only', 'Extra tokens are for today only', 'startsAt');
  const schedule = await prisma.schedule.findFirst({ where: { providerId: p.id, mode: 'clinic', weekday: istWeekday(istDate(now)) } });
  const minutes = schedule?.slotMinutes ?? 15;
  await assertPatient(customerId, i.patientId);
  const followUp = await freeFollowUpOf(prisma, p.id, i.patientId, startsAt);
  const q = moneyQuote(p.clinicFeePaise, { payMode: 'at_clinic', freeFollowUp: !!followUp });
  return withTx(async (tx, fx) => {
    const tokenNo = await nextToken(tx, p.id, startsAt);
    const type: BookingType = p.kind === 'dietitian' ? 'diet' : 'doctor';
    const b = await tx.booking.create({
      data: {
        code: await nextCode(tx, type), type, mode: 'clinic', patientId: i.patientId, customerId, hospitalId: p.hospitalId, branchId: schedule?.branchId ?? null,
        providerId: p.id, startsAt, endsAt: new Date(startsAt.getTime() + minutes * 60_000), status: 'confirmed', payMode: 'at_clinic',
        feePaise: q.feePaise, platformFeePaise: 0, discountPaise: 0, totalPaise: q.totalPaise, notes: i.notes ?? 'Walk-in (extra token)',
        followUpOfId: followUp, tokenNo, isExtra: true, slotKey: `extra:${p.id}:${startsAt.toISOString()}:${tokenNo}`, slotExclusive: false, createdAt: now,
      },
    });
    await tx.bookingEvent.create({ data: { bookingId: b.id, from: null, to: 'confirmed', actorUserId: a.userId, actorRole: a.role, reason: 'extra token (walk-in)', at: now } });
    await applySideEffects(tx, fx, b, b, a, {});
    const owner = await tx.user.findUniqueOrThrow({ where: { id: customerId }, select: { shareReportsConsent: true } });
    if (owner.shareReportsConsent) {
      await tx.shareGrant.upsert({ where: { patientId_providerId_scope: { patientId: i.patientId, providerId: p.id, scope: 'reports' } }, create: { patientId: i.patientId, providerId: p.id }, update: { expiresAt: null } });
    }
    return b;
  });
}
