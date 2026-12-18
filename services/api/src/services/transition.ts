import { canTransition, refundFor, STATUS_LABEL, TERMINAL, UH_ROLES, type BookingStatus, type Role } from '@uh/shared';
import type { Booking } from '@prisma/client';
import type { Tx } from '../db.js';
import { deps } from '../deps.js';
import { AppError, badRequest, forbidden } from '../lib/errors.js';
import type { Effects } from '../lib/effects.js';
import type { Actor } from '../lib/auth.js';
import { clock } from '../lib/clock.js';
import { istDateLabel, istTimeLabel } from '../lib/time.js';
import { notify, notifyHospitalRoles } from '../notify/index.js';
import { capturedPayment, createRefund } from './refunds.js';
import { invalidateSlots, nextFreeProviderSlot } from './slots.js';
import { getSetting, refundWindows } from './settings.js';
import { audit } from '../lib/audit.js';

/** Statuses after which the hold on the hospital's transfer is released into settlement. */
const RELEASE_ON: BookingStatus[] = ['completed', 'report_ready', 'no_show', 'cancelled_by_patient', 'cancelled_by_clinic', 'sample_rejected'];
const FREES_SLOT: BookingStatus[] = ['cancelled_by_patient', 'cancelled_by_clinic', 'payment_failed', 'rescheduled'];

export type TransitionOpts = {
  reason?: string;
  /** Set by uh_* force moves; requires a reason and is audited. */
  force?: boolean;
  /** Override the policy refund (e.g. admin chose an amount). */
  refundOverridePaise?: number;
  /** Extra fields to set with the status change. */
  patch?: Partial<Pick<Booking, 'collectorUserId' | 'collectorEtaMin' | 'paidAtClinic' | 'clinicPayMethod' | 'doctorJoinedAt'>>;
  ip?: string | null;
  /** The bot cancels on the customer's behalf: cap the refund. */
  refundCapPaise?: number;
};

export function describe(b: Pick<Booking, 'type' | 'mode'>, providerName?: string | null, tests?: string[]) {
  if (b.type === 'lab') return tests?.length ? tests.join(', ') : 'Lab test';
  const who = providerName ?? (b.type === 'diet' ? 'your dietitian' : 'your doctor');
  return b.mode === 'video' ? `Video call with ${who}` : `Visit to ${who}`;
}

export async function bookingSummary(tx: Tx, b: Booking) {
  const [patient, provider, hospital, tests] = await Promise.all([
    tx.patient.findUnique({ where: { id: b.patientId }, select: { name: true } }),
    b.providerId ? tx.provider.findUnique({ where: { id: b.providerId }, select: { name: true } }) : null,
    tx.hospital.findUnique({ where: { id: b.hospitalId }, select: { name: true } }),
    b.labTestIds.length ? tx.labTest.findMany({ where: { id: { in: b.labTestIds } }, select: { name: true } }) : [],
  ]);
  return {
    bookingId: b.id,
    code: b.code,
    patientName: patient?.name ?? 'Patient',
    providerName: provider?.name ?? null,
    hospitalName: hospital?.name ?? '',
    what: describe(b, provider?.name, tests.map((t) => t.name)),
    when: `${istDateLabel(b.startsAt)}, ${istTimeLabel(b.startsAt)}`,
    time: istTimeLabel(b.startsAt),
  };
}

/**
 * The one way to change a booking's status (CONTRACT §5). Checks the shared table, writes a BookingEvent,
 * and runs side effects (notifications, ledger, refunds) in the same transaction; gateway calls run after commit.
 */
export async function transition(tx: Tx, fx: Effects, bookingId: string, to: BookingStatus, a: Actor, o: TransitionOpts = {}): Promise<Booking> {
  await tx.$queryRaw`SELECT id FROM "Booking" WHERE id = ${bookingId} FOR UPDATE`;
  const b = await tx.booking.findUniqueOrThrow({ where: { id: bookingId } });
  const from = b.status as BookingStatus;
  const role = a.role as Role;
  const uh = UH_ROLES.includes(role);

  if (from === to && to !== 'collector_assigned') throw new AppError(409, 'invalid_transition', `Booking is already ${to}`);
  const check = canTransition(b.type, b.mode, from, to, role);
  if (!check.ok) {
    if (check.code === 'forbidden') throw forbidden(`Your role cannot move a booking to ${to}`);
    throw new AppError(409, 'invalid_transition', `Cannot move a booking from ${from} to ${to}`);
  }
  if (uh) {
    if (!o.reason?.trim()) throw badRequest('reason_required', 'A reason is required for an Urban Health override', 'reason');
    if (!(TERMINAL.includes(to) || flowHas(b, to))) throw new AppError(409, 'invalid_transition', `${to} is not a status for this kind of booking`);
  }

  const now = clock.now();
  const cancelled = to === 'cancelled_by_patient' || to === 'cancelled_by_clinic';
  const updated = await tx.booking.update({
    where: { id: b.id },
    data: {
      status: to,
      ...(o.patch ?? {}),
      ...(cancelled ? { cancelReason: o.reason ?? null, cancelledBy: role } : {}),
      ...(RELEASE_ON.includes(to) && !b.releasedAt ? { releasedAt: now } : {}),
      ...(to === 'in_call' && !b.doctorJoinedAt ? { doctorJoinedAt: now } : {}),
    },
  });
  await tx.bookingEvent.create({ data: { bookingId: b.id, from, to, actorUserId: a.userId, actorRole: role, reason: o.reason ?? null, at: now } });
  if (uh) await audit(tx, a, null, 'booking.force_transition', 'Booking', b.id, { status: from }, { status: to, reason: o.reason });

  await applySideEffects(tx, fx, b, updated, a, o);
  if (FREES_SLOT.includes(to)) fx.add(() => invalidateSlots({ providerId: b.providerId, hospitalId: b.type === 'lab' ? b.hospitalId : null }));
  return updated;
}

function flowHas(b: Booking, to: BookingStatus) {
  const lab = ['collector_assigned', 'collector_on_way', 'collector_arrived', 'sample_collected', 'processing', 'report_ready', 'sample_rejected', 'checked_in'];
  const clinic = ['checked_in', 'with_doctor', 'completed'];
  const video = ['waiting_room', 'in_call', 'completed'];
  const common = ['confirmed'];
  if (b.type === 'lab') return [...lab, ...common].includes(to) && (b.mode === 'home' || !['collector_assigned', 'collector_on_way', 'collector_arrived'].includes(to));
  return [...common, ...(b.mode === 'video' ? video : clinic)].includes(to);
}

export async function applySideEffects(tx: Tx, fx: Effects, before: Booking, b: Booking, a: Actor, o: TransitionOpts) {
  const to = b.status as BookingStatus;
  const now = clock.now();
  const s = () => bookingSummary(tx, b);

  if (to === 'confirmed') {
    if (b.mode === 'video' && !b.videoRoomId) {
      const room = await deps().video.createRoom(b.id);
      await tx.booking.update({ where: { id: b.id }, data: { videoRoomId: room.roomId } });
    }
    const sum = await s();
    await notify(tx, b.customerId, 'booking_confirmed', sum);
    if (b.type !== 'lab') await notifyHospitalRoles(tx, b.hospitalId, ['front_desk'], 'desk_new_booking', sum);
    else await notifyHospitalRoles(tx, b.hospitalId, ['lab_staff'], 'desk_new_booking', sum);
  }

  if (to === 'cancelled_by_patient' || to === 'cancelled_by_clinic') {
    const pay = await capturedPayment(tx, b.id);
    let refundPaise = 0;
    if (pay) {
      const by = to === 'cancelled_by_patient' ? 'patient' : UH_ROLES.includes(a.role) ? 'urban_health' : 'clinic';
      const policy = refundFor(before, before.startsAt, now, by, await refundWindows(tx));
      refundPaise = o.refundOverridePaise ?? policy.refundPaise;
      if (o.refundCapPaise !== undefined && refundPaise > o.refundCapPaise) throw new AppError(422, 'refund_over_cap', 'Refund is above the allowed cap');
      if (refundPaise > 0) await createRefund(tx, fx, b, { amountPaise: refundPaise, reason: o.reason ?? to, rule: o.refundOverridePaise !== undefined ? 'override' : policy.rule, actor: a });
    }
    if (to === 'cancelled_by_clinic') {
      let nextSlot: string | null = null;
      if (b.providerId) {
        const n = await nextFreeProviderSlot(b.providerId, now, b.mode === 'video' ? 'video' : 'clinic', tx);
        if (n) nextSlot = `${istDateLabel(new Date(n.startsAt))}, ${istTimeLabel(new Date(n.startsAt))}`;
      }
      await notify(tx, b.customerId, 'booking_cancelled_by_clinic', { ...(await s()), nextSlot, refundPaise });
      await checkReviewFlag(tx, b.hospitalId);
    } else {
      await notify(tx, b.customerId, 'booking_cancelled', { ...(await s()), refundPaise });
    }
  }

  if (to === 'payment_failed') await notify(tx, b.customerId, 'payment_failed', await s());

  if (to === 'waiting_room' || (to === 'in_call' && before.status === 'confirmed')) {
    // nothing extra: the video token route handles room access
  }

  if (to === 'collector_on_way') {
    const collector = b.collectorUserId ? await tx.user.findUnique({ where: { id: b.collectorUserId }, select: { name: true } }) : null;
    await notify(tx, b.customerId, 'collector_on_way', { ...(await s()), collectorName: collector?.name ?? 'Our collector', etaMin: b.collectorEtaMin ?? 30 });
  }

  if (to === 'collector_arrived') {
    const collector = b.collectorUserId ? await tx.user.findUnique({ where: { id: b.collectorUserId }, select: { name: true } }) : null;
    await notify(tx, b.customerId, 'collector_arrived', { ...(await s()), collectorName: collector?.name ?? 'Our collector' });
  }

  if (to === 'report_ready') {
    await tx.labReport.upsert({
      where: { bookingId: b.id },
      create: { bookingId: b.id, patientId: b.patientId, status: 'ready', releasedAt: now },
      update: { status: 'ready', releasedAt: now },
    });
    await notify(tx, b.customerId, 'report_ready', await s());
  }

  if (to === 'sample_collected' || to === 'processing') {
    await tx.labReport.upsert({ where: { bookingId: b.id }, create: { bookingId: b.id, patientId: b.patientId, status: 'processing' }, update: {} });
  }

  if (to === 'sample_rejected') {
    // A free re-collection booking, the next day at the same time.
    const startsAt = new Date(b.startsAt.getTime() + 86_400_000);
    const seq = await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('booking_code_lab_seq') AS n`;
    const re = await tx.booking.create({
      data: {
        code: `L${seq[0]!.n}`,
        type: b.type, mode: b.mode, patientId: b.patientId, customerId: b.customerId, hospitalId: b.hospitalId, branchId: b.branchId,
        labTestIds: b.labTestIds, startsAt, endsAt: new Date(b.endsAt.getTime() + 86_400_000), addressId: b.addressId,
        status: 'confirmed', payMode: b.payMode, feePaise: 0, platformFeePaise: 0, discountPaise: 0, totalPaise: 0,
        freeRecollectionOfId: b.id, slotKey: `recollect:${b.id}`, slotExclusive: false, notes: 'Free re-collection', createdAt: now,
      },
    });
    await tx.bookingEvent.create({ data: { bookingId: re.id, from: null, to: 'confirmed', actorUserId: a.userId, actorRole: a.role, reason: `Re-collection for ${b.code}`, at: now } });
    await notify(tx, b.customerId, 'booking_confirmed', await bookingSummary(tx, re));
  }

  if (RELEASE_ON.includes(to)) {
    const pay = await tx.payment.findFirst({ where: { bookingId: b.id, transferId: { not: null }, transferOnHold: true } });
    if (pay?.transferId) {
      const transferId = pay.transferId;
      await tx.payment.update({ where: { id: pay.id }, data: { transferOnHold: false } });
      fx.add(() => deps().gateway.releaseTransfer(transferId));
    }
  }
}

/** Three clinic cancellations in 7 days set the hospital's review flag (admin Partners screen). */
async function checkReviewFlag(tx: Tx, hospitalId: string) {
  const threshold = await getSetting('clinic_cancel_review_threshold', tx);
  const since = new Date(clock.now().getTime() - 7 * 86_400_000);
  const n = await tx.bookingEvent.count({ where: { to: 'cancelled_by_clinic', at: { gte: since }, booking: { hospitalId } } });
  if (n >= threshold) await tx.hospital.update({ where: { id: hospitalId }, data: { reviewFlag: true } });
}

export { STATUS_LABEL };
