import type { BookingStatus } from '@uh/shared';
import { ACTIVE, BEFORE_VISIT, systemMay } from '../lib/statuses.js';
import { prisma } from '../db.js';
import { deps } from '../deps.js';
import { clock } from '../lib/clock.js';
import { withTx } from '../lib/effects.js';
import { addDays, istDate, istDateLabel } from '../lib/time.js';
import type { Actor } from '../lib/auth.js';
import { transition, bookingSummary } from '../services/transition.js';
import { notify } from '../notify/index.js';
import { processOutbox } from '../notify/index.js';
import { retryPendingRefunds } from '../services/refunds.js';
import { runSettlements, previousWeek } from '../services/settlements.js';
import { getSetting } from '../services/settings.js';

/**
 * Background jobs (CONTRACT §8). Each is a plain function of `now` so tests can run it directly;
 * the BullMQ worker (src/worker.ts) schedules them.
 */
const SYSTEM: Actor = { userId: null, role: 'system', hospitalId: null };
const MIN = 60_000;

async function safeMove(id: string, to: Parameters<typeof transition>[3], reason: string) {
  try {
    await withTx((tx, fx) => transition(tx, fx, id, to, SYSTEM, { reason }));
    return true;
  } catch (e) {
    deps().log.warn({ bookingId: id, to, err: (e as Error).message }, 'job transition skipped');
    return false;
  }
}

/** WhatsApp/push reminders 24h and 1h before, and "join video" 10 min before. */
export async function reminders(now = clock.now()) {
  const rows = await prisma.booking.findMany({
    where: { status: { in: BEFORE_VISIT }, startsAt: { gt: new Date(now.getTime() - 5 * MIN), lte: new Date(now.getTime() + 24 * 60 * MIN) } },
  });
  let sent = 0;
  for (const b of rows) {
    const left = b.startsAt.getTime() - now.getTime();
    let key: 'reminder_24h' | 'reminder_1h' | 'video_room_open' | null = null;
    if (b.mode === 'video' && left <= 10 * MIN && !b.remindersSent.includes('video_room_open')) key = 'video_room_open';
    else if (left > 10 * MIN && left <= 60 * MIN && !b.remindersSent.includes('reminder_1h')) key = 'reminder_1h';
    else if (left > 60 * MIN && left <= 24 * 60 * MIN && !b.remindersSent.includes('reminder_24h')) key = 'reminder_24h';
    if (!key) continue;
    const k = key;
    await prisma.$transaction(async (tx) => {
      const claimed = await tx.booking.updateMany({ where: { id: b.id, NOT: { remindersSent: { has: k } } }, data: { remindersSent: { push: k } } });
      if (!claimed.count) return;
      await notify(tx, b.customerId, k, await bookingSummary(tx, b));
      sent++;
    });
  }
  return { checked: rows.length, sent };
}

/** Confirmed but never checked in, 30 min after the end → no_show. */
export async function noShowSweep(now = clock.now()) {
  const after = await getSetting('no_show_after_minutes');
  // Any active booking whose flow lets the system mark a no-show from its current status (e.g. confirmed, lab visit not checked in).
  const rows = await prisma.booking.findMany({ where: { status: { in: ACTIVE }, endsAt: { lt: new Date(now.getTime() - after * MIN) } }, select: { id: true, type: true, mode: true, status: true } });
  let moved = 0;
  for (const b of rows) {
    if (!systemMay(b.type, b.mode, b.status as BookingStatus, 'no_show')) continue;
    // A video patient waiting for a late doctor is the clinic's fault: video-doctor-late handles it.
    if (b.status === 'waiting_room') continue;
    if (await safeMove(b.id, 'no_show', 'not checked in')) moved++;
  }
  return { checked: rows.length, moved };
}

/** Patient in the waiting room, doctor not in the call 15 min after start → cancelled_by_clinic with a full refund. */
export async function videoDoctorLate(now = clock.now()) {
  const late = await getSetting('video_doctor_late_minutes');
  const rows = await prisma.booking.findMany({ where: { mode: 'video', status: 'waiting_room', doctorJoinedAt: null, startsAt: { lt: new Date(now.getTime() - late * MIN) } }, select: { id: true } });
  let moved = 0;
  for (const b of rows) if (await safeMove(b.id, 'cancelled_by_clinic', 'Doctor did not join within 15 minutes')) moved++;
  return { checked: rows.length, moved };
}

/** pending_payment older than 15 min → payment_failed (frees the slot). */
export async function paymentExpiry(now = clock.now()) {
  const mins = await getSetting('payment_expiry_minutes');
  const rows = await prisma.booking.findMany({ where: { status: 'pending_payment', createdAt: { lt: new Date(now.getTime() - mins * MIN) } }, select: { id: true } });
  let moved = 0;
  for (const b of rows) {
    if (await safeMove(b.id, 'payment_failed', 'payment window expired')) {
      await prisma.payment.updateMany({ where: { bookingId: b.id, status: 'created' }, data: { status: 'failed' } });
      moved++;
    }
  }
  return { checked: rows.length, moved };
}

/** Monday 02:00 IST: draft settlements for the previous Mon–Sun. */
export async function settlementWeekly(now = clock.now()) {
  const created = await runSettlements(previousWeek(now));
  return { created: created.length };
}

/** Deliver queued WhatsApp / email / push, and retry gateway refunds. */
export async function outbox() {
  const r = await processOutbox();
  const refunds = await retryPendingRefunds();
  return { ...r, refundsRetried: refunds };
}

/** Remind the patient 2 days before a prescription's follow-up date. */
export async function followUpDue(now = clock.now()) {
  const rows = await prisma.prescription.findMany({ where: { followUpInDays: { not: null }, followUpReminded: false }, include: { booking: true, provider: true, patient: true } });
  let sent = 0;
  for (const r of rows) {
    const due = new Date(r.signedAt.getTime() + r.followUpInDays! * 86_400_000);
    if (due.getTime() - 2 * 86_400_000 > now.getTime()) continue;
    if (due.getTime() + 7 * 86_400_000 < now.getTime()) {
      await prisma.prescription.update({ where: { id: r.id }, data: { followUpReminded: true } });
      continue;
    }
    await prisma.$transaction(async (tx) => {
      const c = await tx.prescription.updateMany({ where: { id: r.id, followUpReminded: false }, data: { followUpReminded: true } });
      if (!c.count) return;
      await notify(tx, r.booking.customerId, 'follow_up_due', { providerName: r.provider.name, patientName: r.patient.name, dueDate: istDateLabel(due), providerId: r.providerId, patientId: r.patientId, bookingId: r.bookingId });
      sent++;
    });
  }
  return { checked: rows.length, sent };
}

/** DELETE /me requests older than 30 days: anonymise the account (bookings and ledger stay for tax records). */
export async function accountDeletion(now = clock.now()) {
  const rows = await prisma.user.findMany({ where: { deletionRequestedAt: { lt: new Date(now.getTime() - 30 * 86_400_000) }, status: 'active', role: 'customer' } });
  for (const u of rows) {
    await prisma.$transaction([
      prisma.user.update({ where: { id: u.id }, data: { name: 'Deleted user', phone: null, email: null, status: 'disabled', dob: null, city: null, whatsappConsent: false, marketingConsent: false } }),
      prisma.patient.updateMany({ where: { ownerUserId: u.id }, data: { name: 'Deleted', dob: null, bloodGroup: null, deletedAt: now } }),
      prisma.address.updateMany({ where: { userId: u.id }, data: { line1: '-', line2: null, lat: null, lng: null, deletedAt: now } }),
      prisma.deviceToken.deleteMany({ where: { userId: u.id } }),
      prisma.session.updateMany({ where: { userId: u.id, revokedAt: null }, data: { revokedAt: now } }),
    ]);
  }
  return { anonymised: rows.length };
}

export const JOBS = {
  reminders: { fn: () => reminders(), every: 5 * MIN },
  'no-show-sweep': { fn: () => noShowSweep(), every: 5 * MIN },
  'video-doctor-late': { fn: () => videoDoctorLate(), every: MIN },
  'payment-expiry': { fn: () => paymentExpiry(), every: MIN },
  'settlement-weekly': { fn: () => settlementWeekly(), pattern: '0 2 * * 1', tz: 'Asia/Kolkata' },
  outbox: { fn: () => outbox(), every: 30_000 },
  'follow-up-due': { fn: () => followUpDue(), pattern: '0 9 * * *', tz: 'Asia/Kolkata' },
  'account-deletion': { fn: () => accountDeletion(), pattern: '30 3 * * *', tz: 'Asia/Kolkata' },
} as const;
export type JobName = keyof typeof JOBS;

export { addDays, istDate };
