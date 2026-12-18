import type { Booking, Role } from '@prisma/client';
import { prisma, type Tx } from '../db.js';
import { deps } from '../deps.js';
import { AppError, unprocessable } from '../lib/errors.js';
import { clock } from '../lib/clock.js';
import type { Effects } from '../lib/effects.js';
import type { Actor } from '../lib/auth.js';
import { recordRefund } from './ledger.js';
import { notify } from '../notify/index.js';
import { getSetting } from './settings.js';

export async function capturedPayment(db: Tx | typeof prisma, bookingId: string) {
  return db.payment.findFirst({ where: { bookingId, status: { in: ['captured', 'partially_refunded', 'refunded'] } }, orderBy: { createdAt: 'desc' } });
}

/** Money still refundable on a booking: captured − refunds already promised (pending or processed). */
export async function refundable(db: Tx | typeof prisma, bookingId: string) {
  const pay = await capturedPayment(db, bookingId);
  if (!pay) return { payment: null, refundablePaise: 0 };
  const r = await db.refund.aggregate({ where: { paymentId: pay.id, status: { in: ['pending', 'processed'] } }, _sum: { amountPaise: true } });
  return { payment: pay, refundablePaise: pay.amountPaise - (r._sum.amountPaise ?? 0) };
}

/** Max a role may refund in one go. null = no cap. Bot is capped separately. */
export async function refundCapFor(role: Role | 'bot', db: Tx | typeof prisma = prisma): Promise<number | null> {
  if (role === 'bot') return getSetting('support_bot_refund_cap_paise', db);
  if (role === 'uh_support') return getSetting('support_agent_refund_cap_paise', db);
  if (role === 'uh_finance' || role === 'uh_super' || role === 'system') return null;
  return 0;
}

/**
 * Create a refund inside the transaction (Refund row + ledger) and queue the gateway call after commit.
 */
export async function createRefund(
  tx: Tx,
  fx: Effects,
  b: Booking,
  i: { amountPaise: number; reason: string; rule?: string; actor: Actor },
) {
  if (i.amountPaise <= 0) return null;
  const { payment, refundablePaise } = await refundable(tx, b.id);
  if (!payment) throw unprocessable('no_payment', 'There is no captured payment on this booking');
  if (i.amountPaise > refundablePaise) throw new AppError(422, 'refund_exceeds_paid', `At most ${refundablePaise} paise can be refunded`, 'amountPaise');
  const hospital = await tx.hospital.findUniqueOrThrow({ where: { id: b.hospitalId }, select: { commissionBps: true } });
  const refund = await tx.refund.create({
    data: {
      paymentId: payment.id,
      bookingId: b.id,
      amountPaise: i.amountPaise,
      reason: i.reason,
      rule: i.rule,
      initiatedBy: i.actor.userId ?? 'system',
      initiatedRole: i.actor.role,
    },
  });
  await recordRefund(tx, b, hospital, i.amountPaise);
  const refundedTotal = payment.amountPaise - refundablePaise + i.amountPaise;
  await tx.payment.update({
    where: { id: payment.id },
    data: { refundedPaise: refundedTotal, status: refundedTotal >= payment.amountPaise ? 'refunded' : 'partially_refunded' },
  });
  fx.add(() => processRefund(refund.id));
  return refund;
}

/** Call the gateway for a pending refund. Retried by the outbox job; gives up (failed) after 5 tries. */
export async function processRefund(refundId: string) {
  const r = await prisma.refund.findUnique({ where: { id: refundId }, include: { payment: true, booking: true } });
  if (!r || r.status !== 'pending') return r;
  try {
    const g = await deps().gateway.refund({ paymentId: r.payment.paymentId!, amountPaise: r.amountPaise, notes: { booking: r.booking.code, refund: r.id } });
    const updated = await prisma.$transaction(async (tx) => {
      const u = await tx.refund.update({
        where: { id: r.id },
        data: { gatewayRefundId: g.refundId, status: g.status === 'processed' ? 'processed' : 'pending', utr: g.utr ?? null, processedAt: g.status === 'processed' ? clock.now() : null, attempts: { increment: 1 } },
      });
      if (g.status === 'processed') await notify(tx, r.booking.customerId, 'refund_sent', { code: r.booking.code, amountPaise: r.amountPaise, utr: g.utr ?? null, bookingId: r.bookingId });
      return u;
    });
    return updated;
  } catch (e) {
    const attempts = r.attempts + 1;
    return prisma.refund.update({ where: { id: r.id }, data: { attempts, lastError: String((e as Error).message).slice(0, 300), status: attempts >= 5 ? 'failed' : 'pending' } });
  }
}

/** Gateway webhook: refund.processed (async refunds). */
export async function markRefundProcessed(gatewayRefundId: string, utr: string | null) {
  const r = await prisma.refund.findFirst({ where: { gatewayRefundId }, include: { booking: true } });
  if (!r || r.status === 'processed') return r;
  return prisma.$transaction(async (tx) => {
    const u = await tx.refund.update({ where: { id: r.id }, data: { status: 'processed', utr, processedAt: clock.now() } });
    await notify(tx, r.booking.customerId, 'refund_sent', { code: r.booking.code, amountPaise: r.amountPaise, utr, bookingId: r.bookingId });
    return u;
  });
}

export async function retryPendingRefunds() {
  const due = await prisma.refund.findMany({ where: { status: 'pending', gatewayRefundId: null, createdAt: { lt: new Date(clock.now().getTime() - 60_000) } }, take: 50 });
  for (const r of due) await processRefund(r.id);
  return due.length;
}
