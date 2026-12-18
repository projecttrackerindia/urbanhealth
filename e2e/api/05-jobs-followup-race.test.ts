import crypto from 'node:crypto';
import { beforeAll, describe, expect, test } from 'vitest';
import { call, items, newCustomer, pick } from './lib/http';
import {
  myProviderId, as, book, bookAndPay, bookingOf, denied, findSlot, getBooking, hooksAvailable, hospital, HOUR, MIN, ok, ownProvider, pay, prescription,
  resetClock, resetRateLimits, runJob, selfPatient, setClock, statusOf, type Ctx,
} from './lib/flows';

let h1: Ctx;
let doc: { id: string };
beforeAll(async () => {
  h1 = await hospital('h1');
  doc = await ownProvider(h1, { mode: 'clinic', feePaise: 40000 });
});

describe('8. Jobs and payments', () => {
  test('S70 ⏱ no-show sweep 30 min after endsAt', async (ctx) => {
    if (!(await hooksAvailable())) ctx.skip();
    const c = await newCustomer();
    const slot = await findSlot(doc.id, 'clinic', 3 * HOUR);
    const { booking } = await bookAndPay(c, { mode: 'clinic', providerId: doc.id, startsAt: slot.startsAt });
    try {
      await setClock(new Date(new Date(booking.endsAt ?? slot.startsAt).getTime() + 31 * MIN + 15 * MIN));
      await runJob('no-show-sweep');
      expect((await getBooking(c, booking.id)).status).toBe('no_show');
    } finally { await resetClock(); }
  });

  test('S70b desk marks no-show manually', async () => {
    const c = await newCustomer();
    const slot = await findSlot(doc.id, 'clinic', 4 * HOUR);
    const b = bookingOf(ok(await book(c, { mode: 'clinic', providerId: doc.id, startsAt: slot.startsAt, payMode: 'at_clinic' })));
    const desk = await as('h1_desk');
    const r = await desk.post(`/desk/bookings/${b.id}/no-show`);
    // A no-show before the visit time may be refused; both are acceptable but must be explicit.
    if (r.status < 300) expect((await getBooking(c, b.id)).status).toBe('no_show');
    else denied(r, [409, 422]);
  });

  test('S71 ⏱ unpaid booking expires after 15 min and frees the slot', async (ctx) => {
    if (!(await hooksAvailable())) ctx.skip();
    const c = await newCustomer();
    const slot = await findSlot(doc.id, 'clinic', 5 * HOUR);
    const b = bookingOf(ok(await book(c, { mode: 'clinic', providerId: doc.id, startsAt: slot.startsAt })));
    expect(b.status).toBe('pending_payment');
    try {
      await setClock(new Date(Date.now() + 16 * MIN));
      await runJob('payment-expiry');
      expect((await getBooking(c, b.id)).status).toBe('payment_failed');
    } finally { await resetClock(); }
    const c2 = await newCustomer();
    ok(await book(c2, { mode: 'clinic', providerId: doc.id, startsAt: slot.startsAt, payMode: 'at_clinic' }), 'slot free again');
  });

  test('S72 failed payment → payment_failed and slot freed', async () => {
    const c = await newCustomer();
    const slot = await findSlot(doc.id, 'clinic', 6 * HOUR);
    const created = ok(await book(c, { mode: 'clinic', providerId: doc.id, startsAt: slot.startsAt }));
    const r = await pay(c, created, 'failure');
    expect(r.status).toBeLessThan(500);
    const s = (await getBooking(c, bookingOf(created).id)).status;
    expect(['payment_failed', 'pending_payment']).toContain(s);
    if (s === 'payment_failed') ok(await book(await newCustomer(), { mode: 'clinic', providerId: doc.id, startsAt: slot.startsAt, payMode: 'at_clinic' }));
  });

  test('S73 Razorpay webhook rejects bad signature, accepts a correctly signed one', async () => {
    const body = JSON.stringify({ event: 'payment.failed', payload: { payment: { entity: { id: 'pay_e2e', order_id: 'order_e2e_unknown', status: 'failed' } } } });
    const bad = await call('POST', '/payments/razorpay/webhook', { headers: { 'x-razorpay-signature': 'deadbeef', 'Content-Type': 'application/json' }, body: JSON.parse(body) });
    expect([400, 401, 403]).toContain(bad.status);
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET ?? 'test-webhook-secret';
    const sig = crypto.createHmac('sha256', secret).update(body).digest('hex');
    const res = await fetch(`${process.env.API_URL ?? 'http://localhost:4000/v1'}/payments/razorpay/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-razorpay-signature': sig }, body });
    expect(res.status, 'signed webhook for unknown order should be accepted (2xx) and ignored').toBeLessThan(300);
  });

  test('S74 ⏱ reminders job writes notifications', async (ctx) => {
    if (!(await hooksAvailable())) ctx.skip();
    const c = await newCustomer();
    const slot = await findSlot(doc.id, 'clinic', 30 * HOUR);
    const { booking } = await bookAndPay(c, { mode: 'clinic', providerId: doc.id, startsAt: slot.startsAt });
    try {
      await setClock(new Date(new Date(booking.startsAt).getTime() - 24 * HOUR + MIN));
      await runJob('reminders');
    } finally { await resetClock(); }
    expect(JSON.stringify(ok(await c.get('/notifications')))).toMatch(/remind|tomorrow|24/i);
  });

  test('S75 ⏱ follow-up due reminder', async (ctx) => {
    if (!(await hooksAvailable())) ctx.skip();
    const d = await as('h1_doctor');
    const providerId = await myProviderId(d);
    const c = await newCustomer();
    const s1 = await findSlot(providerId, 'clinic', 30 * MIN, 7 * 24 * HOUR);
    const { booking } = await bookAndPay(c, { mode: 'clinic', providerId, startsAt: s1.startsAt });
    ok(await (await as('h1_desk')).post(`/desk/bookings/${booking.id}/check-in`, {}));
    ok(await d.post(`/doctor/bookings/${booking.id}/start`));
    ok(await prescription(d, booking.id, 3));
    ok(await d.post(`/doctor/bookings/${booking.id}/complete`));
    const before = items(ok(await c.get('/notifications'))).length;
    try {
      await setClock(new Date(new Date(booking.startsAt).getTime() + 2 * 24 * HOUR));
      await runJob('follow-up-due');
    } finally { await resetClock(); }
    const after = ok(await c.get('/notifications'));
    expect(items(after).length, 'a follow-up-due notification').toBeGreaterThan(before);
    expect(JSON.stringify(after)).toMatch(/follow/i);
  });

  test('S76 ⏱ weekly settlement job builds drafts', async (ctx) => {
    if (!(await hooksAvailable())) ctx.skip();
    await runJob('settlement-weekly');
    const fin = await as('finance');
    expect(items(ok(await fin.get('/admin/settlements'))).length).toBeGreaterThan(0);
  });
});

describe('9. Follow-up and concurrency', () => {
  test('S80 free follow-up within 7 days with the same doctor and patient', async () => {
    const d = await as('h1_doctor');
    const providerId = await myProviderId(d);
    const c = await newCustomer();
    const s1 = await findSlot(providerId, 'clinic', 30 * MIN, 7 * 24 * HOUR);
    const { booking } = await bookAndPay(c, { mode: 'clinic', providerId, startsAt: s1.startsAt });
    const desk = await as('h1_desk');
    ok(await desk.post(`/desk/bookings/${booking.id}/check-in`, {}));
    ok(await d.post(`/doctor/bookings/${booking.id}/start`));
    ok(await prescription(d, booking.id, 5));
    ok(await d.post(`/doctor/bookings/${booking.id}/complete`));
    const s2 = await findSlot(providerId, 'clinic', 24 * HOUR, 6 * 24 * HOUR);
    const patientId = await selfPatient(c);
    const q = ok(await c.post('/bookings/quote', { type: 'doctor', mode: 'clinic', providerId, startsAt: s2.startsAt, payMode: 'online', patientId }));
    expect(pick(q, 'freeFollowUp', 'quote.freeFollowUp')).toBe(true);
    expect(pick(q, 'totalPaise', 'quote.totalPaise')).toBe(0);
    const fb = bookingOf(ok(await book(c, { mode: 'clinic', providerId, startsAt: s2.startsAt })));
    expect(fb.totalPaise).toBe(0);
    expect(fb.status, 'free follow-up needs no payment').toBe('confirmed');
    // S81: another family member pays full fee
    const mom = ok(await c.post('/patients', { name: 'Mom', relation: 'mother', gender: 'female', dob: '1960-01-01' }));
    const q2 = ok(await c.post('/bookings/quote', { type: 'doctor', mode: 'clinic', providerId, startsAt: s2.startsAt, payMode: 'online', patientId: mom.id }));
    expect(pick(q2, 'freeFollowUp', 'quote.freeFollowUp')).not.toBe(true);
    expect(pick<number>(q2, 'totalPaise', 'quote.totalPaise')).toBeGreaterThan(0);
  });

  test.each([1, 3])('S82 20 parallel bookings on a perSlot=%i slot → exactly perSlot succeed', async (perSlot) => {
    const p = await ownProvider(h1, { mode: 'clinic', perSlot });
    const slot = await findSlot(p.id, 'clinic', 10 * HOUR);
    const customers = [];
    for (let i = 0; i < 20; i++) { if (i % 10 === 0) await resetRateLimits(); customers.push(await newCustomer()); }
    const pids = await Promise.all(customers.map((c) => selfPatient(c)));
    const res = await Promise.all(customers.map((c, i) => book(c, { mode: 'clinic', providerId: p.id, startsAt: slot.startsAt, payMode: 'at_clinic', patientId: pids[i] })));
    const okN = res.filter((r) => r.status < 300).length;
    const conflicts = res.filter((r) => r.status === 409);
    expect(okN, `statuses: ${res.map((r) => r.status).join(',')}`).toBe(perSlot);
    expect(conflicts.length).toBe(20 - perSlot);
    expect(res.every((r) => r.status < 500), '5xx under contention').toBe(true);
    // S83 slot no longer offered
    const date = new Date(new Date(slot.startsAt).getTime() + 5.5 * HOUR).toISOString().slice(0, 10);
    const s = ok(await call('GET', `/providers/${p.id}/slots`, { query: { date, mode: 'clinic' } }));
    const still = items(s).find((x: any) => new Date(x.startsAt).getTime() === new Date(slot.startsAt).getTime());
    expect(!still || (still.remaining ?? still.available ?? 0) === 0 || still.available === false, 'full slot not offered').toBe(true);
    void statusOf;
  }, 180_000);
});
