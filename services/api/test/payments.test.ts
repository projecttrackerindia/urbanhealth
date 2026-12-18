import { beforeEach, describe, expect, it } from 'vitest';
import { api, prisma, resetDb, getApp, makeWorld, doctorBooking, assertLedgerBalanced, fakeGw, type World } from './helpers.js';
import { signWebhook } from '../src/adapters/payments.js';

let w: World;
beforeEach(async () => { await resetDb(); await getApp(); w = await makeWorld(); });

const hook = async (body: object, sig?: string) => {
  const raw = JSON.stringify(body);
  const app = await getApp();
  const r = await app.inject({ method: 'POST', url: '/v1/payments/razorpay/webhook', headers: { 'content-type': 'application/json', ...(sig !== '' ? { 'x-razorpay-signature': sig ?? signWebhook(raw, 'whsec_test') } : {}) }, payload: raw });
  return { status: r.statusCode, body: JSON.parse(r.body) };
};
const captured = (orderId: string, amount: number, id = 'pay_X1') => ({ event: 'payment.captured', payload: { payment: { entity: { id, order_id: orderId, amount, method: 'upi' } } } });

describe('Razorpay webhook', () => {
  it('rejects a bad or missing signature', async () => {
    const b = await doctorBooking(w, {}, 'none');
    const pay = await prisma.payment.findFirstOrThrow({ where: { bookingId: b.id } });
    expect((await hook(captured(pay.orderId, pay.amountPaise), 'deadbeef')).status).toBe(401);
    expect((await hook(captured(pay.orderId, pay.amountPaise), '')).body.error.code).toBe('invalid_signature');
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).status).toBe('pending_payment');
  });

  it('payment.captured confirms once; duplicates are ignored (idempotent)', async () => {
    const b = await doctorBooking(w, {}, 'none');
    const pay = await prisma.payment.findFirstOrThrow({ where: { bookingId: b.id } });
    expect((await hook(captured(pay.orderId, pay.amountPaise))).status).toBe(200);
    expect((await hook(captured(pay.orderId, pay.amountPaise))).status).toBe(200);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).status).toBe('confirmed');
    expect(await prisma.bookingEvent.count({ where: { bookingId: b.id, to: 'confirmed' } })).toBe(1);
    expect(await assertLedgerBalanced(b.id)).toEqual({ ledger: 51900, gateway: 51900 });
    // Route transfer created on hold for the partner's net share.
    const t = fakeGw().calls.find((c) => c.op === 'transfer')!;
    expect(t.args).toMatchObject({ amountPaise: 44050, onHold: true, account: 'acc_test123' });
  });

  it('rejects an amount mismatch', async () => {
    const b = await doctorBooking(w, {}, 'none');
    const pay = await prisma.payment.findFirstOrThrow({ where: { bookingId: b.id } });
    expect((await hook(captured(pay.orderId, 100))).body.error.code).toBe('amount_mismatch');
  });

  it('payment.failed → payment_failed and the slot frees', async () => {
    const b = await doctorBooking(w, {}, 'none');
    const pay = await prisma.payment.findFirstOrThrow({ where: { bookingId: b.id } });
    await hook({ event: 'payment.failed', payload: { payment: { entity: { id: 'pay_F', order_id: pay.orderId, amount: pay.amountPaise, error_description: 'declined' } } } });
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).status).toBe('payment_failed');
    expect(await prisma.notification.count({ where: { kind: 'payment_failed' } })).toBe(1);
  });

  it('refund.processed marks an async refund done with UTR', async () => {
    const b = await doctorBooking(w);
    const pay = await prisma.payment.findFirstOrThrow({ where: { bookingId: b.id } });
    const r = await prisma.refund.create({ data: { paymentId: pay.id, bookingId: b.id, amountPaise: 1000, reason: 'x', initiatedBy: 'x', initiatedRole: 'uh_finance', gatewayRefundId: 'rfnd_1' } });
    await hook({ event: 'refund.processed', payload: { refund: { entity: { id: 'rfnd_1', payment_id: pay.paymentId, amount: 1000, acquirer_data: { utr: 'UTR123' } } } } });
    expect(await prisma.refund.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({ status: 'processed', utr: 'UTR123' });
  });

  it('unknown events are accepted and ignored', async () => {
    expect((await hook({ event: 'settlement.processed', payload: {} })).status).toBe(200);
  });

  it('test/complete: only the owner (or UH) and only with an order', async () => {
    const b = await doctorBooking(w, {}, 'none');
    expect((await api(w.c2.u).post('/v1/payments/test/complete', { bookingId: b.id })).statusCode).toBe(404);
    expect((await api(w.sA.desk).post('/v1/payments/test/complete', { bookingId: b.id })).statusCode).toBe(404);
    expect((await api(w.uh.ops).post('/v1/payments/test/complete', { bookingId: b.id })).body.bookingStatus).toBe('confirmed');
  });

  it('checkout verify callback', async () => {
    const b = await doctorBooking(w, {}, 'none');
    const pay = await prisma.payment.findFirstOrThrow({ where: { bookingId: b.id } });
    const r = await api(w.c1.u).post('/v1/payments/verify', { razorpayOrderId: pay.orderId, razorpayPaymentId: 'pay_cb', razorpaySignature: 'sig' });
    expect(r.body).toMatchObject({ ok: true, bookingStatus: 'pending_payment' });
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: pay.id } })).status).toBe('authorized');
    expect((await api(w.c2.u).post('/v1/payments/verify', { razorpayOrderId: pay.orderId, razorpayPaymentId: 'p', razorpaySignature: 's' })).statusCode).toBe(404);
  });
});
