import type { Schedule } from '@prisma/client';
import { prisma } from '../db.js';
import { clock } from '../lib/clock.js';
import { istDate } from '../lib/time.js';
import { generateProviderSlots } from './slots.js';
import { withTx } from '../lib/effects.js';
import { transition } from './transition.js';
import type { Actor } from '../lib/auth.js';

const OPEN = ['pending_payment', 'confirmed'] as const;

export async function futureBookings(providerId: string) {
  return prisma.booking.findMany({
    where: { providerId, status: { in: [...OPEN] }, startsAt: { gt: clock.now() } },
    include: { patient: { select: { name: true } } },
    orderBy: { startsAt: 'asc' },
  });
}

export const affectedDTO = (b: { id: string; code: string; startsAt: Date; mode: string; status: string; patient: { name: string } }) => ({ id: b.id, code: b.code, startsAt: b.startsAt.toISOString(), mode: b.mode, status: b.status, patientName: b.patient.name });

/** Bookings that no longer fit a proposed weekly schedule. */
export async function bookingsOutsideSchedule(providerId: string, week: Pick<Schedule, 'weekday' | 'start' | 'end' | 'mode' | 'slotMinutes' | 'perSlot' | 'branchId'>[]) {
  const future = await futureBookings(providerId);
  return future.filter((b) => {
    const slots = generateProviderSlots(providerId, istDate(b.startsAt), week, [], new Map(), new Date(0), b.mode as 'clinic' | 'video');
    return !slots.some((s) => s.startsAt === b.startsAt.toISOString());
  });
}

export async function bookingsInLeave(providerId: string, from: Date, to: Date) {
  return (await futureBookings(providerId)).filter((b) => b.startsAt < to && b.endsAt > from);
}

/** Cancel as clinic cancellations: full refund + WhatsApp with the next free slot (via notify). */
export async function cancelAsClinic(ids: string[], a: Actor, reason: string) {
  const out: string[] = [];
  for (const id of ids) {
    await withTx((tx, fx) => transition(tx, fx, id, 'cancelled_by_clinic', a, { reason }));
    out.push(id);
  }
  return out;
}
