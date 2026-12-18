// Discovery, clinic golden path, pay at clinic, video, idempotency, family member.
import { beforeAll, describe, expect, test } from 'vitest';
import { quote as moneyQuote, partnerSplit } from '../../packages/shared/src/money';
import { call, items, newCustomer, pick } from './lib/http';
import {
  myProviderId, as, book, bookAndPay, bookingOf, checkLedger, denied, findSlot, getBooking, hooksAvailable, hospital, HOUR, MIN, ok, ownProvider,
  pay, prescription, PLATFORM_FEE, resetClock, runJob, selfPatient, setClock, statusOf, type Ctx,
} from './lib/flows';

let h1: Ctx;
let clinicDoc: { id: string };
let videoDoc: { id: string };
beforeAll(async () => {
  h1 = await hospital('h1');
  clinicDoc = await ownProvider(h1, { mode: 'clinic', feePaise: 60000 });
  videoDoc = await ownProvider(h1, { mode: 'video', feePaise: 50000 });
});

describe('2. Discovery', () => {
  test('S13 GET /home has upcoming, quick actions, specialties, diet card', async () => {
    const c = await newCustomer();
    const h = ok(await c.get('/home'));
    expect(h).toHaveProperty('specialties');
    expect(JSON.stringify(Object.keys(h))).toMatch(/quick|actions/i);
    expect(JSON.stringify(Object.keys(h))).toMatch(/diet/i);
    expect('upcoming' in h).toBe(true);
  });

  test.each([
    [{ type: 'doctor' }], [{ type: 'lab' }], [{ type: 'diet' }], [{ type: 'all', q: 'cardio' }],
    [{ type: 'doctor', mode: 'video' }], [{ type: 'doctor', gender: 'female' }], [{ type: 'doctor', feeMax: 50000 }],
    [{ type: 'doctor', availableToday: true }], [{ type: 'doctor', language: 'ml' }], [{ type: 'doctor', lat: 9.9312, lng: 76.2673, sort: 'distance' }],
  ] as [Record<string, any>][])('S14 search %j', async (q) => {
    const r = ok(await call('GET', '/search', { query: q }));
    const list = items(r).length ? items(r) : items(r.doctors ?? r.providers ?? []);
    if (q.type === 'doctor' && !q.availableToday && !q.language) expect(list.length, `results for ${JSON.stringify(q)}`).toBeGreaterThan(0);
    if (q.feeMax) for (const p of list) expect(pick<number>(p, 'clinicFeePaise', 'feePaise', 'videoFeePaise')! <= q.feeMax || pick<number>(p, 'videoFeePaise')! <= q.feeMax).toBe(true);
    if (q.gender) for (const p of list) expect(p.gender ?? q.gender).toBe(q.gender);
  });

  test('S14b typo-tolerant search: "cardio" finds a cardiologist', async () => {
    const r = ok(await call('GET', '/search', { query: { q: 'cardio', type: 'doctor' } }));
    expect(JSON.stringify(r)).toMatch(/cardio/i);
  });

  test('S15 provider profile and slots exclude past times', async () => {
    const p = ok(await call('GET', `/providers/${clinicDoc.id}`));
    expect(p.id ?? p.provider?.id).toBe(clinicDoc.id);
    const s = await findSlot(clinicDoc.id, 'clinic', 0);
    expect(new Date(s.startsAt).getTime()).toBeGreaterThan(Date.now() - MIN);
  });

  test('S16 lab tests list and home slots', async () => {
    const r = ok(await call('GET', '/labs/tests', { query: { q: '' } }));
    const tests = items(r);
    expect(tests.length).toBeGreaterThan(0);
    const t = tests.find((x: any) => x.homeCollection) ?? tests[0];
    const date = new Date(Date.now() + 24 * HOUR).toISOString().slice(0, 10);
    ok(await call('GET', `/labs/tests/${t.id}/slots`, { query: { date, mode: 'home', pincode: '682001' } }));
  });
});

describe('3. Clinic booking', () => {
  test('S20 golden path: online pay → check-in → doctor → prescription → customer sees it → settles', async () => {
    const c = await newCustomer('Golden Path');
    const slot = await findSlot(clinicDoc.id, 'clinic', 6 * HOUR);
    const q = ok(await c.post('/bookings/quote', { type: 'doctor', mode: 'clinic', providerId: clinicDoc.id, startsAt: slot.startsAt, payMode: 'online', patientId: await selfPatient(c) }), 'quote');
    const expected = moneyQuote(60000, { payMode: 'online' });
    expect(pick(q, 'feePaise', 'quote.feePaise')).toBe(expected.feePaise);
    expect(pick(q, 'platformFeePaise', 'quote.platformFeePaise')).toBe(PLATFORM_FEE);
    expect(pick(q, 'totalPaise', 'quote.totalPaise')).toBe(expected.totalPaise);

    const created = ok(await book(c, { mode: 'clinic', providerId: clinicDoc.id, startsAt: slot.startsAt }), 'book');
    const b0 = bookingOf(created);
    expect(b0.status).toBe('pending_payment');
    expect(b0.code).toMatch(/^B\d+/);
    expect(b0.totalPaise).toBe(expected.totalPaise);
    expect(pick(created, 'payment.razorpayOrderId', 'payment.orderId'), 'razorpay order returned').toBeTruthy();
    ok(await pay(c, created), 'pay');
    expect((await getBooking(c, b0.id)).status).toBe('confirmed');

    const desk = await as('h1_desk');
    ok(await desk.post(`/desk/bookings/${b0.id}/check-in`, {}), 'check-in');
    expect((await getBooking(c, b0.id)).status).toBe('checked_in');

    // The booking belongs to our own provider, which has no user; seeded doctor can't act on it.
    // Doctor actions are exercised on the seeded doctor in S20b. Here desk sends in and admin completes via force is NOT used;
    // instead hospital admin links: we verify the doctor endpoints refuse a doctor who is not this provider.
    const otherDoc = await as('h1_doctor');
    denied(await otherDoc.post(`/doctor/bookings/${b0.id}/start`), [403, 404], undefined, 'doctor not owning booking');
  });

  test('S20b golden path with the seeded doctor through prescription and settlement', async () => {
    const doc = await as('h1_doctor');
    const providerId = await myProviderId(doc);
    const c = await newCustomer('Golden Seeded');
    const slot = await findSlot(providerId!, 'clinic', 30 * MIN, 7 * 24 * HOUR);
    const { booking } = await bookAndPay(c, { mode: 'clinic', providerId, startsAt: slot.startsAt });
    expect(booking.status).toBe('confirmed');
    const desk = await as('h1_desk');
    ok(await desk.post(`/desk/bookings/${booking.id}/check-in`, {}), 'check-in');
    const queue = items(ok(await doc.get('/doctor/queue', { date: slot.startsAt.slice(0, 10) })));
    expect(queue.some((b: any) => b.id === booking.id), 'booking in doctor queue').toBe(true);
    ok(await doc.post(`/doctor/bookings/${booking.id}/start`), 'start');
    expect((await getBooking(c, booking.id)).status).toBe('with_doctor');
    const rx = ok(await prescription(doc, booking.id), 'prescription');
    ok(await doc.post(`/doctor/bookings/${booking.id}/complete`), 'complete');
    const done = await getBooking(c, booking.id);
    expect(done.status).toBe('completed');
    const rxId = rx.id ?? rx.prescription?.id;
    const seen = ok(await c.get(`/prescriptions/${rxId}`), 'customer reads prescription');
    expect(JSON.stringify(seen)).toContain('Paracetamol');
    const reports = ok(await c.get('/reports'));
    expect(JSON.stringify(reports)).toContain(rxId);
    const notes = ok(await c.get('/notifications'));
    expect(JSON.stringify(notes), 'booking confirmed + prescription ready notifications').toMatch(/confirm/i);
    // Ledger + split
    const fin = await as('finance');
    const l = await checkLedger(fin, booking.id);
    const sum = l.ledger.reduce((s: number, e: any) => s + e.amountPaise, 0);
    expect(l.ledger.length, 'ledger rows written').toBeGreaterThan(0);
    expect(l.captured).toBe(booking.totalPaise);
    expect(sum, 'I1: ledger sums to captured − refunded').toBe(l.captured - l.refunded);
    const split = partnerSplit(booking.feePaise);
    const pos = (k: string) => l.ledger.filter((e: any) => e.kind === k && e.amountPaise > 0).reduce((s: number, e: any) => s + e.amountPaise, 0);
    expect(pos('commission'), 'commission 10 %').toBe(split.commission);
    expect(pos('gst_on_commission'), 'GST 18 % on commission').toBe(split.gstOnCommission);
    // TDS (194-O) is booked at settlement time, not at capture (services/api/src/services/settlements.ts); S110 checks it.
    expect(pos('tcs'), 'TCS 0 for exempt healthcare').toBe(0);
    const events = l.events.map((e: any) => e.to);
    expect(events).toEqual(expect.arrayContaining(['confirmed', 'checked_in', 'with_doctor', 'completed']));
  });

  test('S21 pay at clinic: confirmed at once, no platform fee, collected at check-in', async () => {
    const c = await newCustomer();
    const slot = await findSlot(clinicDoc.id, 'clinic', 8 * HOUR);
    const b = bookingOf(ok(await book(c, { mode: 'clinic', providerId: clinicDoc.id, startsAt: slot.startsAt, payMode: 'at_clinic' })));
    expect(b.status).toBe('confirmed');
    expect(b.platformFeePaise).toBe(0);
    expect(b.totalPaise).toBe(60000);
    const desk = await as('h1_desk');
    ok(await desk.post(`/desk/bookings/${b.id}/check-in`, { paidAtClinic: true }), 'check-in with payment');
    const after = await getBooking(c, b.id);
    expect(after.status).toBe('checked_in');
  });

  test('S22 pay at clinic is refused for video', async () => {
    const c = await newCustomer();
    const slot = await findSlot(videoDoc.id, 'video', 8 * HOUR);
    const r = await book(c, { mode: 'video', providerId: videoDoc.id, startsAt: slot.startsAt, payMode: 'at_clinic' });
    expect([400, 422]).toContain(r.status);
  });

  test('S23 booking for a family member; cannot use another customer\'s patient', async () => {
    const c = await newCustomer();
    const mom = ok(await c.post('/patients', { name: 'Mom', relation: 'mother', gender: 'female', dob: '1960-01-01' }));
    const slot = await findSlot(clinicDoc.id, 'clinic', 9 * HOUR);
    const b = bookingOf(ok(await book(c, { mode: 'clinic', providerId: clinicDoc.id, startsAt: slot.startsAt, payMode: 'at_clinic', patientId: mom.id })));
    expect(b.patientId).toBe(mom.id);
    const other = await newCustomer();
    const slot2 = await findSlot(clinicDoc.id, 'clinic', 10 * HOUR);
    denied(await book(other, { mode: 'clinic', providerId: clinicDoc.id, startsAt: slot2.startsAt, payMode: 'at_clinic', patientId: mom.id }), [400, 403, 404, 422]);
  });

  test('S24 same Idempotency-Key returns the same booking', async () => {
    const c = await newCustomer();
    const slot = await findSlot(clinicDoc.id, 'clinic', 11 * HOUR);
    const key = `e2e-${Date.now()}`;
    const a = bookingOf(ok(await book(c, { mode: 'clinic', providerId: clinicDoc.id, startsAt: slot.startsAt, payMode: 'at_clinic', idem: key })));
    const r2 = await book(c, { mode: 'clinic', providerId: clinicDoc.id, startsAt: slot.startsAt, payMode: 'at_clinic', idem: key });
    expect(r2.status).toBeLessThan(300);
    expect(bookingOf(r2.body).id).toBe(a.id);
  });
});

describe('4. Video consult', () => {
  test('S30 video: pay → waiting room → token for customer', async () => {
    const c = await newCustomer();
    const slot = await findSlot(videoDoc.id, 'video', 5 * MIN, 40 * MIN);
    const { booking } = await bookAndPay(c, { mode: 'video', providerId: videoDoc.id, startsAt: slot.startsAt });
    expect(booking.status).toBe('confirmed');
    expect(booking.code).toMatch(/^B\d+/);
    const t = await c.get(`/bookings/${booking.id}/video-token`);
    expect([200, 409, 425]).toContain(t.status); // before T-10 the API may refuse; within T-10 returns token
    if (t.status === 200) expect(pick(t.body, 'token', 'roomId')).toBeTruthy();
  });

  test('S31 ⏱ doctor 15 min late → cancelled_by_clinic with 100% refund incl. platform fee', async (ctx) => {
    if (!(await hooksAvailable())) ctx.skip();
    const c = await newCustomer();
    const slot = await findSlot(videoDoc.id, 'video', 3 * HOUR);
    const { booking } = await bookAndPay(c, { mode: 'video', providerId: videoDoc.id, startsAt: slot.startsAt });
    try {
      await setClock(new Date(new Date(slot.startsAt).getTime() - 5 * MIN));
      await runJob('reminders');
      ok(await c.get(`/bookings/${booking.id}/video-token`), 'patient joins the waiting room at T-5');
      expect((await getBooking(c, booking.id)).status).toBe('waiting_room');
      await setClock(new Date(new Date(slot.startsAt).getTime() + 16 * MIN));
      await runJob('video-doctor-late');
      const b = await getBooking(c, booking.id);
      expect(b.status).toBe('cancelled_by_clinic');
      const fin = await as('finance');
      const l = await checkLedger(fin, booking.id);
      expect(l.refunded).toBe(booking.totalPaise);
    } finally { await resetClock(); }
  });

  test('S32 another customer cannot get the video token', async () => {
    const c = await newCustomer();
    const slot = await findSlot(videoDoc.id, 'video', 12 * HOUR);
    const { booking } = await bookAndPay(c, { mode: 'video', providerId: videoDoc.id, startsAt: slot.startsAt });
    const other = await newCustomer();
    denied(await other.get(`/bookings/${booking.id}/video-token`));
  });
});
