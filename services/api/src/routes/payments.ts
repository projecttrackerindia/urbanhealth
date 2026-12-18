import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { PaymentTestCompleteBody, PaymentVerifyBody } from '@uh/shared';
import { prisma } from '../db.js';
import { deps } from '../deps.js';
import { authenticate, actor, isUh } from '../lib/auth.js';
import { AppError, notFound, unauthorized, unprocessable } from '../lib/errors.js';
import { signWebhook, verifyWebhook, verifyCheckoutSignature } from '../adapters/payments.js';
import { onPaymentCaptured, onPaymentFailed } from '../services/bookings.js';
import { markRefundProcessed } from '../services/refunds.js';
import { clock } from '../lib/clock.js';

/** Razorpay webhook body (only the parts we use). */
type Webhook = { event: string; payload: { payment?: { entity: { id: string; order_id: string; amount: number; method?: string; error_description?: string } }; refund?: { entity: { id: string; payment_id: string; amount: number; acquirer_data?: { utr?: string } } } } };

export async function handleWebhook(raw: string, signature: string | undefined) {
  if (!verifyWebhook(raw, signature, deps().config.RAZORPAY_WEBHOOK_SECRET)) throw new AppError(401, 'invalid_signature', 'Webhook signature check failed');
  const body = JSON.parse(raw) as Webhook;
  const pay = body.payload.payment?.entity;
  try {
    return await dispatch(body, pay);
  } catch (e) {
    // A signed event for an order we do not know (other environment, deleted data): acknowledge so Razorpay stops retrying.
    if (e instanceof AppError && e.code === 'not_found') {
      deps().log.warn({ event: body.event, orderId: pay?.order_id }, 'webhook for unknown order ignored');
      return { ignored: true };
    }
    throw e;
  }
}

async function dispatch(body: Webhook, pay: NonNullable<Webhook['payload']['payment']>['entity'] | undefined): Promise<{ ignored: true } | Record<string, unknown>> {
  switch (body.event) {
    case 'payment.captured':
    case 'order.paid':
      if (pay) return onPaymentCaptured({ orderId: pay.order_id, paymentId: pay.id, amountPaise: pay.amount, method: pay.method });
      break;
    case 'payment.failed':
      if (pay) return onPaymentFailed({ orderId: pay.order_id, paymentId: pay.id, reason: pay.error_description });
      break;
    case 'refund.processed': {
      const r = body.payload.refund?.entity;
      if (r) await markRefundProcessed(r.id, r.acquirer_data?.utr ?? null);
      break;
    }
  }
  return { ignored: true };
}

export const paymentRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post('/payments/razorpay/webhook', { config: { rateLimit: false }, schema: { tags: ['payments'], security: [], description: 'Razorpay webhook. Signed with X-Razorpay-Signature (HMAC-SHA256 of the raw body).', body: z.any() } }, async (req) => {
    if (!req.rawBody) throw unauthorized('Missing body');
    const r = await handleWebhook(req.rawBody, req.headers['x-razorpay-signature'] as string | undefined);
    return { ok: true, ...((r as any)?.ignored ? { ignored: true } : {}) };
  });

  /** Client checkout callback: lets the app show success before the webhook lands. The webhook stays the source of truth. */
  app.post('/payments/verify', { onRequest: authenticate, schema: { tags: ['payments'], body: PaymentVerifyBody } }, async (req) => {
    const pay = await prisma.payment.findUnique({ where: { orderId: req.body.razorpayOrderId }, include: { booking: true } });
    if (!pay || pay.booking.customerId !== actor(req).userId) throw notFound('Payment');
    const secret = deps().config.RAZORPAY_KEY_SECRET ?? '';
    const ok = deps().config.PAYMENTS_MODE === 'test' || verifyCheckoutSignature(req.body.razorpayOrderId, req.body.razorpayPaymentId, req.body.razorpaySignature, secret);
    if (!ok) throw new AppError(400, 'invalid_signature', 'Payment signature check failed');
    if (pay.status === 'created') await prisma.payment.update({ where: { id: pay.id }, data: { status: 'authorized', paymentId: req.body.razorpayPaymentId } });
    return { ok: true, bookingStatus: pay.booking.status };
  });

  if (deps().config.PAYMENTS_MODE === 'test') {
    /** Test mode only: simulate Razorpay's signed webhook for a booking's open order. */
    app.post('/payments/test/complete', { onRequest: authenticate, schema: { tags: ['payments'], description: 'PAYMENTS_MODE=test only. Simulates the Razorpay webhook.', body: PaymentTestCompleteBody } }, async (req) => {
      const a = actor(req);
      const b = await prisma.booking.findUnique({ where: { id: req.body.bookingId }, include: { payments: { orderBy: { createdAt: 'desc' }, take: 1 } } });
      if (!b || (a.role === 'customer' && b.customerId !== a.userId) || (a.role !== 'customer' && !isUh(a.role))) throw notFound('Booking');
      const pay = b.payments[0];
      if (!pay) throw unprocessable('no_order', 'This booking has no payment order');
      const paymentId = `pay_test_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
      const event = req.body.outcome === 'captured' ? 'payment.captured' : 'payment.failed';
      const raw = JSON.stringify({ event, created_at: Math.floor(clock.now().getTime() / 1000), payload: { payment: { entity: { id: paymentId, order_id: pay.orderId, amount: pay.amountPaise, currency: 'INR', method: req.body.method, status: req.body.outcome, error_description: req.body.outcome === 'failed' ? 'Simulated failure' : undefined } } } });
      await handleWebhook(raw, signWebhook(raw, deps().config.RAZORPAY_WEBHOOK_SECRET));
      const after = await prisma.booking.findUniqueOrThrow({ where: { id: b.id } });
      return { ok: true, paymentId, bookingStatus: after.status };
    });
  }
};
