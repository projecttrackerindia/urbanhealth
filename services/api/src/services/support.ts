import type { SupportThread } from '@prisma/client';
import { STATUS_LABEL, type BookingStatus } from '@uh/shared';
import { prisma } from '../db.js';
import { deps } from '../deps.js';
import type { AgentTool } from '../adapters/support-agent.js';
import { withTx } from '../lib/effects.js';
import { istDateLabel, istTimeLabel } from '../lib/time.js';
import { cancelPreview } from './bookings.js';
import { transition } from './transition.js';
import { refundCapFor } from './refunds.js';
import { AppError } from '../lib/errors.js';
import { customerMayCancel } from '../lib/statuses.js';

export const SUPPORT_TOOLS: AgentTool[] = [
  { name: 'get_booking', description: 'Look up one of the customer\'s bookings by code (e.g. B4502) or id.', input_schema: { type: 'object', properties: { booking: { type: 'string' } }, required: ['booking'] } },
  { name: 'get_refund_status', description: 'Refunds on one of the customer\'s bookings, with status and UTR.', input_schema: { type: 'object', properties: { booking: { type: 'string' } }, required: ['booking'] } },
  { name: 'cancel_booking_preview', description: 'What the customer would get back if they cancelled now (policy).', input_schema: { type: 'object', properties: { booking: { type: 'string' } }, required: ['booking'] } },
  { name: 'refund_by_policy', description: 'Cancel the booking for the customer and refund strictly by policy. Only after the customer confirms. Refunds above ₹500 go to a person.', input_schema: { type: 'object', properties: { booking: { type: 'string' }, reason: { type: 'string' } }, required: ['booking'] } },
  { name: 'handoff_to_human', description: 'Pass the chat to a human agent.', input_schema: { type: 'object', properties: { reason: { type: 'string' } }, required: ['reason'] } },
];

async function findOwnBooking(userId: string, ref: unknown) {
  const s = String(ref ?? '').trim();
  if (!s) return null;
  return prisma.booking.findFirst({ where: { customerId: userId, OR: [{ id: s }, { code: s.toUpperCase() }] } });
}

export async function runBot(thread: SupportThread) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: thread.userId } });
  const history = await prisma.supportMessage.findMany({ where: { threadId: thread.id }, orderBy: { at: 'asc' }, take: 40 });
  const booking = thread.bookingId ? await prisma.booking.findUnique({ where: { id: thread.bookingId } }) : null;
  let handoffReason: string | null = null;

  const exec = async (name: string, input: Record<string, unknown>): Promise<unknown> => {
    if (name === 'handoff_to_human') { handoffReason = String(input.reason ?? 'handoff'); return { ok: true }; }
    const b = await findOwnBooking(user.id, input.booking);
    if (!b) return { error: 'booking not found' };
    if (name === 'get_booking') {
      return { code: b.code, status: b.status, statusLabel: STATUS_LABEL[b.status as BookingStatus], when: `${istDateLabel(b.startsAt)} ${istTimeLabel(b.startsAt)}`, type: b.type, mode: b.mode, totalPaise: b.totalPaise };
    }
    if (name === 'get_refund_status') {
      const refunds = await prisma.refund.findMany({ where: { bookingId: b.id }, orderBy: { createdAt: 'desc' } });
      return { code: b.code, refunds: refunds.map((r) => ({ amountPaise: r.amountPaise, status: r.status, utr: r.utr, createdAt: r.createdAt.toISOString() })) };
    }
    if (name === 'cancel_booking_preview') {
      if (!customerMayCancel(b.type, b.mode, b.status as BookingStatus)) return { error: `booking is ${STATUS_LABEL[b.status as BookingStatus]} and cannot be cancelled` };
      return { code: b.code, ...(await cancelPreview(b, 'patient')) };
    }
    if (name === 'refund_by_policy') {
      if (!customerMayCancel(b.type, b.mode, b.status as BookingStatus)) return { error: 'booking cannot be cancelled now' };
      const cap = (await refundCapFor('bot'))!;
      const p = await cancelPreview(b, 'patient');
      if (p.refundPaise > cap) { handoffReason = `refund ${p.refundPaise} above bot cap`; return { handoff: true, reason: 'refund above the bot limit' }; }
      try {
        await withTx((tx, fx) => transition(tx, fx, b.id, 'cancelled_by_patient', { userId: user.id, role: 'customer', hospitalId: null }, { reason: 'Cancelled via support bot', refundCapPaise: cap }));
      } catch (e) {
        if (e instanceof AppError && e.code === 'refund_over_cap') { handoffReason = 'refund above cap'; return { handoff: true }; }
        return { error: (e as Error).message };
      }
      return { ok: true, code: b.code, refundPaise: p.refundPaise, rule: p.rule };
    }
    return { error: 'unknown tool' };
  };

  let result;
  try {
    result = await deps().supportAgent.respond({
      history: history.map((m) => ({ from: m.from, body: m.body })),
      tools: SUPPORT_TOOLS,
      exec,
      context: { userName: user.name ?? 'there', bookingId: booking?.id ?? null, bookingCode: booking?.code ?? null },
    });
  } catch (e) {
    deps().log.error({ err: e }, 'support bot failed');
    result = { reply: 'Sorry, I am having trouble right now. I have passed your chat to our team.', confidence: 'low' as const, handoff: true, toolCalls: [] };
  }
  const handoff = result.handoff || result.confidence === 'low' || !!handoffReason;
  await prisma.$transaction(async (tx) => {
    await tx.supportMessage.create({ data: { threadId: thread.id, from: 'bot', body: result.reply, meta: { confidence: result.confidence, toolCalls: result.toolCalls.map((t) => ({ name: t.name, input: t.input })) } as any } });
    if (handoff) {
      await tx.supportThread.update({ where: { id: thread.id }, data: { status: 'waiting_human', priority: 1 } });
      await tx.supportMessage.create({ data: { threadId: thread.id, from: 'system', body: `Handed to a person: ${handoffReason ?? (result.confidence === 'low' ? 'low confidence' : 'requested')}` } });
    }
  });
  return { reply: result.reply, handoff };
}
