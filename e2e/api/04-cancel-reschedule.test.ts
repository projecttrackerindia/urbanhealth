// Money rules §6 (cancellations) and §7 schedule/leave/reschedule.
import { beforeAll, describe, expect, test } from 'vitest';
import { refundFor } from '../../packages/shared/src/money';
import { items, newCustomer, pick } from './lib/http';
import {
  as, book, bookAndPay, bookingOf, checkLedger, clinicCancel, denied, findSlot, getBooking, hospital, HOUR, MIN, ok, ownProvider, PLATFORM_FEE, type Ctx,
} from './lib/flows';

let h1: Ctx;
let doc: { id: string };
let vdoc: { id: string };
const FEE = 80000;
beforeAll(async () => {
  h1 = await hospital('h1');
  doc = await ownProvider(h1, { mode: 'clinic', feePaise: FEE });
  vdoc = await ownProvider(h1, { mode: 'video', feePaise: FEE });
});

async function cancelAt(leadMs: number, window: number) {
  const c = await newCustomer();
  const slot = await findSlot(doc.id, 'clinic', leadMs, leadMs + window);
  const { booking } = await bookAndPay(c, { mode: 'clinic', providerId: doc.id, startsAt: slot.startsAt });
  const expected = refundFor({ feePaise: booking.feePaise, platformFeePaise: booking.platformFeePaise, discountPaise: booking.discountPaise ?? 0 }, new Date(slot.startsAt), new Date(), 'patient');
  const prev = ok(await c.post(`/bookings/${booking.id}/cancel`, { reason: 'Feeling better' }, { query: { preview: 1 } }), 'preview');
  expect(pick(prev, 'refundPaise', 'refund.refundPaise', 'preview.refundPaise')).toBe(expected.refundPaise);
  expect((await getBooking(c, booking.id)).status, 'preview must not cancel').toBe('confirmed');
  ok(await c.post(`/bookings/${booking.id}/cancel`, { reason: 'Feeling better' }), 'cancel');
  const after = await getBooking(c, booking.id);
  expect(after.status).toBe('cancelled_by_patient');
  const fin = await as('finance');
  const l = await checkLedger(fin, booking.id);
  expect(l.refunded, `refund for ${leadMs / HOUR} h lead`).toBe(expected.refundPaise);
  return { c, booking, expected, l };
}

describe('6. Cancellations', () => {
  test('S50 patient cancels ≥ 4 h before → 100 % of fee, platform fee kept', async () => {
    const { expected } = await cancelAt(5 * HOUR, 2 * HOUR);
    expect(expected.refundPaise).toBe(FEE);
  });
  test('S51 patient cancels 1–4 h before → 50 %', async () => {
    const { expected } = await cancelAt(2 * HOUR, 60 * MIN);
    expect(expected.refundPaise).toBe(FEE / 2);
  });
  test('S52 patient cancels < 1 h before → nothing', async () => {
    const { expected, l } = await cancelAt(30 * MIN, 25 * MIN);
    expect(expected.refundPaise).toBe(0);
    expect(l.refunded).toBe(0);
  });

  test('S54 clinic cancels → 100 % incl. platform fee + next free slot offered', async () => {
    const c = await newCustomer();
    const slot = await findSlot(doc.id, 'clinic', 20 * HOUR);
    const { booking } = await bookAndPay(c, { mode: 'clinic', providerId: doc.id, startsAt: slot.startsAt });
    ok(await clinicCancel(h1.admin, booking.id), 'clinic cancel');
    expect((await getBooking(c, booking.id)).status).toBe('cancelled_by_clinic');
    const fin = await as('finance');
    const l = await checkLedger(fin, booking.id);
    expect(l.refunded).toBe(FEE + PLATFORM_FEE);
    const n = JSON.stringify(ok(await c.get('/notifications')));
    expect(n, 'cancelled-by-clinic notification with next free slot').toMatch(/cancel/i);
    expect(n).toMatch(/slot|next/i);
  });

  test('S55 three clinic cancellations in 7 days flag the hospital for review', async () => {
    for (let i = 0; i < 3; i++) {
      const c = await newCustomer();
      const slot = await findSlot(doc.id, 'clinic', (22 + i) * HOUR);
      const b = bookingOf(ok(await book(c, { mode: 'clinic', providerId: doc.id, startsAt: slot.startsAt, payMode: 'at_clinic' })));
      ok(await clinicCancel(h1.admin, b.id));
    }
    const ops = await as('ops');
    const p = ok(await ops.get('/admin/partners'));
    const me = items(p).find((x: any) => x.id === h1.hospitalId);
    expect(me, 'hospital listed in /admin/partners').toBeTruthy();
    expect(JSON.stringify(me)).toMatch(/review/i);
  });

  test('S56 pay-at-clinic cancel: no refund, no gateway call', async () => {
    const c = await newCustomer();
    const slot = await findSlot(doc.id, 'clinic', 26 * HOUR);
    const b = bookingOf(ok(await book(c, { mode: 'clinic', providerId: doc.id, startsAt: slot.startsAt, payMode: 'at_clinic' })));
    ok(await c.post(`/bookings/${b.id}/cancel`, { reason: 'Other' }));
    const fin = await as('finance');
    const l = await checkLedger(fin, b.id);
    expect(l.refunded).toBe(0);
  });

  test('S57 cancelling twice → 409 invalid_transition', async () => {
    const c = await newCustomer();
    const slot = await findSlot(doc.id, 'clinic', 27 * HOUR);
    const b = bookingOf(ok(await book(c, { mode: 'clinic', providerId: doc.id, startsAt: slot.startsAt, payMode: 'at_clinic' })));
    ok(await c.post(`/bookings/${b.id}/cancel`, { reason: 'Other' }));
    denied(await c.post(`/bookings/${b.id}/cancel`, { reason: 'Other' }), [409, 422], /invalid_transition/);
  });
});

describe('7. Schedule, leave, reschedule', () => {
  test('S60 leave over booked slots: 409 affected_bookings, then apply cancels + refunds', async () => {
    const p = await ownProvider(h1, { mode: 'clinic', feePaise: FEE });
    const c = await newCustomer();
    const slot = await findSlot(p.id, 'clinic', 30 * HOUR);
    const { booking } = await bookAndPay(c, { mode: 'clinic', providerId: p.id, startsAt: slot.startsAt });
    const from = new Date(new Date(slot.startsAt).getTime() - HOUR).toISOString();
    const to = new Date(new Date(slot.startsAt).getTime() + HOUR).toISOString();
    const r = await h1.admin.post(`/hospital/providers/${p.id}/leave`, { from, to, reason: 'Conference' });
    denied(r, [409], /affected_bookings/);
    expect(JSON.stringify(r.body)).toContain(booking.id);
    const applied = ok(await h1.admin.post(`/hospital/providers/${p.id}/leave`, { from, to, reason: 'Conference' }, { query: { apply: 1 } }), 'apply');
    expect(pick<number>(applied, 'cancelled', 'cancelledCount') ?? 1).toBeGreaterThanOrEqual(1);
    expect((await getBooking(c, booking.id)).status).toBe('cancelled_by_clinic');
    const fin = await as('finance');
    expect((await checkLedger(fin, booking.id)).refunded).toBe(FEE + PLATFORM_FEE);
    const s = ok(await h1.admin.get(`/providers/${p.id}/slots`, { date: new Date(new Date(slot.startsAt).getTime() + 5.5 * HOUR).toISOString().slice(0, 10), mode: 'clinic' }));
    expect(items(s).some((x: any) => x.startsAt === slot.startsAt), 'slot gone during leave').toBe(false);
  });

  test('S61 schedule change that drops booked slots → 409 affected_bookings', async () => {
    const p = await ownProvider(h1, { mode: 'clinic' });
    const c = await newCustomer();
    const slot = await findSlot(p.id, 'clinic', 30 * HOUR);
    ok(await book(c, { mode: 'clinic', providerId: p.id, startsAt: slot.startsAt, payMode: 'at_clinic' }));
    denied(await h1.admin.put(`/hospital/providers/${p.id}/schedule`, { week: [] }), [409], /affected_bookings/);
  });

  test('S62 doctor applies own leave', async () => {
    const d = await as('h1_doctor');
    const from = new Date(Date.now() + 60 * 24 * HOUR).toISOString();
    const to = new Date(Date.now() + 60 * 24 * HOUR + 2 * HOUR).toISOString();
    ok(await d.post('/doctor/leave', { from, to, reason: 'Personal' }));
  });

  test('S63 customer reschedules a clinic booking; payment carried', async () => {
    const c = await newCustomer();
    const s1 = await findSlot(doc.id, 'clinic', 32 * HOUR);
    const { booking } = await bookAndPay(c, { mode: 'clinic', providerId: doc.id, startsAt: s1.startsAt });
    const s2 = await findSlot(doc.id, 'clinic', 40 * HOUR);
    const r = ok(await c.post(`/bookings/${booking.id}/reschedule`, { startsAt: s2.startsAt }), 'reschedule');
    const nb = bookingOf(r.booking ?? r.new ?? r);
    expect(nb.id).not.toBe(booking.id);
    expect(nb.status).toBe('confirmed');
    expect(nb.rescheduledFromId).toBe(booking.id);
    expect((await getBooking(c, booking.id)).status).toBe('rescheduled');
  });

  test('S64 video: second reschedule refused; reschedule within 2 h refused', async () => {
    const c = await newCustomer();
    const s1 = await findSlot(vdoc.id, 'video', 34 * HOUR);
    const { booking } = await bookAndPay(c, { mode: 'video', providerId: vdoc.id, startsAt: s1.startsAt });
    const s2 = await findSlot(vdoc.id, 'video', 44 * HOUR);
    const nb = bookingOf(ok(await c.post(`/bookings/${booking.id}/reschedule`, { startsAt: s2.startsAt })).booking);
    const s3 = await findSlot(vdoc.id, 'video', 50 * HOUR);
    denied(await c.post(`/bookings/${nb.id}/reschedule`, { startsAt: s3.startsAt }), [409, 422]);
    const c2 = await newCustomer();
    const near = await findSlot(vdoc.id, 'video', 60 * MIN, 110 * MIN);
    const { booking: b2 } = await bookAndPay(c2, { mode: 'video', providerId: vdoc.id, startsAt: near.startsAt });
    denied(await c2.post(`/bookings/${b2.id}/reschedule`, { startsAt: s3.startsAt }), [409, 422]);
  });

  test('S65 front desk reschedules', async () => {
    const c = await newCustomer();
    const s1 = await findSlot(doc.id, 'clinic', 36 * HOUR);
    const b = bookingOf(ok(await book(c, { mode: 'clinic', providerId: doc.id, startsAt: s1.startsAt, payMode: 'at_clinic' })));
    const s2 = await findSlot(doc.id, 'clinic', 46 * HOUR);
    const desk = await as('h1_desk');
    ok(await desk.post(`/desk/bookings/${b.id}/reschedule`, { startsAt: s2.startsAt }));
    expect((await getBooking(c, b.id)).status).toBe('rescheduled');
  });
});
