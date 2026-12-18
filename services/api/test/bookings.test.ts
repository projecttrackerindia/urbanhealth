import { beforeEach, describe, expect, it } from 'vitest';
import { api, at, day, clock, prisma, resetDb, getApp, makeWorld, doctorBooking, labBooking, bookVia, assertLedgerBalanced, fakeMsg, type World } from './helpers.js';

let w: World;
beforeEach(async () => { await resetDb(); await getApp(); w = await makeWorld(); });

describe('quote', () => {
  it('online: fee + ₹19 platform fee; at clinic: fee only', async () => {
    const c = api(w.c1.u);
    const q = await c.post('/v1/bookings/quote', { type: 'doctor', mode: 'clinic', providerId: w.docA.p.id, patientId: w.c1.self.id, startsAt: at(day(2), '10:00'), payMode: 'online' });
    expect(q.statusCode).toBe(200);
    expect(q.body).toMatchObject({ feePaise: 50000, platformFeePaise: 1900, totalPaise: 51900, freeFollowUp: false, hospitalId: w.A.h.id });
    const q2 = await c.post('/v1/bookings/quote', { type: 'doctor', mode: 'clinic', providerId: w.docA.p.id, patientId: w.c1.self.id, startsAt: at(day(2), '10:00'), payMode: 'at_clinic' });
    expect(q2.body.totalPaise).toBe(50000);
    const q3 = await c.post('/v1/bookings/quote', { type: 'doctor', mode: 'video', providerId: w.docA.p.id, patientId: w.c1.self.id, startsAt: at(day(2), '19:00') });
    expect(q3.body.feePaise).toBe(40000);
  });

  it('platform fee follows the admin setting', async () => {
    await prisma.setting.create({ data: { key: 'platform_fee_paise', value: 2500 } });
    const q = await api(w.c1.u).post('/v1/bookings/quote', { type: 'doctor', mode: 'clinic', providerId: w.docA.p.id, patientId: w.c1.self.id, startsAt: at(day(2), '10:00') });
    expect(q.body.platformFeePaise).toBe(2500);
  });

  it('lab: sum of test prices', async () => {
    const q = await api(w.c1.u).post('/v1/bookings/quote', { type: 'lab', mode: 'home', labTestIds: [w.tests[0]!.id, w.tests[1]!.id], patientId: w.c1.self.id, startsAt: at(day(2), '08:00') });
    expect(q.body).toMatchObject({ feePaise: 95000, totalPaise: 96900 });
  });

  it('rejects invalid slots, past times, other people\'s patients, wrong type, pay-at-clinic for video', async () => {
    const c = api(w.c1.u);
    const base = { type: 'doctor', mode: 'clinic', providerId: w.docA.p.id, patientId: w.c1.self.id };
    expect((await c.post('/v1/bookings/quote', { ...base, startsAt: at(day(2), '10:07') })).body.error.code).toBe('slot_unavailable');
    expect((await c.post('/v1/bookings/quote', { ...base, startsAt: at(day(2), '15:00') })).body.error.code).toBe('slot_unavailable');
    expect((await c.post('/v1/bookings/quote', { ...base, startsAt: at(day(-1), '10:00') })).body.error.code).toBe('slot_in_past');
    expect((await c.post('/v1/bookings/quote', { ...base, patientId: w.c2.self.id, startsAt: at(day(2), '10:00') })).statusCode).toBe(404);
    expect((await c.post('/v1/bookings/quote', { ...base, type: 'diet', startsAt: at(day(2), '10:00') })).body.error.code).toBe('type_mismatch');
    expect((await c.post('/v1/bookings/quote', { ...base, mode: 'video', payMode: 'at_clinic', startsAt: at(day(2), '19:00') })).body.error.code).toBe('pay_at_clinic_not_allowed');
    expect((await c.post('/v1/bookings/quote', { type: 'lab', mode: 'home', labTestIds: [w.tests[2]!.id], patientId: w.c1.self.id, startsAt: at(day(2), '08:00') })).body.error.code).toBe('no_home_collection');
  });

  it('role check: staff cannot quote or book as a customer', async () => {
    expect((await api(w.sA.desk).post('/v1/bookings/quote', {})).statusCode).toBe(403);
    expect((await api(null).post('/v1/bookings', {})).statusCode).toBe(401);
  });
});

describe('create booking', () => {
  it('online: pending_payment + Razorpay order; paying confirms, notifies, writes a balanced ledger', async () => {
    const r = await api(w.c1.u).post('/v1/bookings', { type: 'doctor', mode: 'clinic', providerId: w.docA.p.id, patientId: w.c1.self.id, startsAt: at(day(2), '10:00'), payMode: 'online' });
    expect(r.statusCode).toBe(201);
    expect(r.body.booking).toMatchObject({ status: 'pending_payment', code: expect.stringMatching(/^B\d+$/), totalPaise: 51900, tokenNo: 1 });
    expect(r.body.payment).toMatchObject({ razorpayOrderId: expect.stringMatching(/^order_/), amountPaise: 51900, currency: 'INR', mode: 'test' });
    const p = await api(w.c1.u).post('/v1/payments/test/complete', { bookingId: r.body.booking.id });
    expect(p.body.bookingStatus).toBe('confirmed');
    expect(await prisma.notification.count({ where: { userId: w.c1.u.id, kind: 'booking_confirmed' } })).toBe(1);
    expect(await prisma.outbox.count({ where: { channel: 'whatsapp', template: 'uh_booking_confirmed' } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: w.sA.desk.id, kind: 'desk_new_booking' } })).toBe(1);
    const bal = await assertLedgerBalanced(r.body.booking.id);
    expect(bal.ledger).toBe(51900);
    expect(bal.gateway).toBe(51900);
    expect(await prisma.shareGrant.count({ where: { patientId: w.c1.self.id, providerId: w.docA.p.id } })).toBe(1);
  });

  it('codes: B for doctor, L for lab, D (4 digits) for diet', async () => {
    const d = await doctorBooking(w);
    const l = await labBooking(w);
    const t = await doctorBooking(w, { provider: w.dietA.p, mode: 'video' });
    expect(d.code).toMatch(/^B\d{4,}$/);
    expect(l.code).toMatch(/^L\d{3,}$/);
    expect(t.code).toMatch(/^D\d{4}$/);
  });

  it('pay at clinic skips pending_payment (confirmed, no order)', async () => {
    const r = await api(w.c1.u).post('/v1/bookings', { type: 'doctor', mode: 'clinic', providerId: w.docA.p.id, patientId: w.c1.self.id, startsAt: at(day(2), '10:15'), payMode: 'at_clinic' });
    expect(r.body.booking.status).toBe('confirmed');
    expect(r.body.payment).toBeNull();
    const ev = await prisma.bookingEvent.findMany({ where: { bookingId: r.body.booking.id } });
    expect(ev.map((e) => [e.from, e.to])).toEqual([[null, 'confirmed']]);
  });

  it('free follow-up within freeFollowUpDays of a completed visit: fee 0, no platform fee, confirmed at once', async () => {
    const first = await doctorBooking(w, { date: day(1), time: '09:00' });
    await prisma.booking.update({ where: { id: first.id }, data: { status: 'completed' } });
    const q = await api(w.c1.u).post('/v1/bookings/quote', { type: 'doctor', mode: 'clinic', providerId: w.docA.p.id, patientId: w.c1.self.id, startsAt: at(day(5), '10:00') });
    expect(q.body).toMatchObject({ freeFollowUp: true, totalPaise: 0, platformFeePaise: 0 });
    const r = await api(w.c1.u).post('/v1/bookings', { type: 'doctor', mode: 'clinic', providerId: w.docA.p.id, patientId: w.c1.self.id, startsAt: at(day(5), '10:00') });
    expect(r.body.booking).toMatchObject({ status: 'confirmed', totalPaise: 0, followUpOfId: first.id });
    // Only one free follow-up per visit, not for another patient, not after the window.
    expect((await api(w.c1.u).post('/v1/bookings/quote', { type: 'doctor', mode: 'clinic', providerId: w.docA.p.id, patientId: w.c1.self.id, startsAt: at(day(6), '10:00') })).body.freeFollowUp).toBe(false);
    expect((await api(w.c1.u).post('/v1/bookings/quote', { type: 'doctor', mode: 'clinic', providerId: w.docA.p.id, patientId: w.c1.mother.id, startsAt: at(day(5), '10:15') })).body.freeFollowUp).toBe(false);
    expect((await api(w.c1.u).post('/v1/bookings/quote', { type: 'doctor', mode: 'clinic', providerId: w.docA2.p.id, patientId: w.c1.self.id, startsAt: at(day(5), '10:15') })).body.freeFollowUp).toBe(false);
  });

  it('follow-up outside the window is charged', async () => {
    const first = await doctorBooking(w, { date: day(1), time: '09:00' });
    await prisma.booking.update({ where: { id: first.id }, data: { status: 'completed' } });
    const q = await api(w.c1.u).post('/v1/bookings/quote', { type: 'doctor', mode: 'clinic', providerId: w.docA.p.id, patientId: w.c1.self.id, startsAt: at(day(9), '10:00') });
    expect(q.body.freeFollowUp).toBe(false);
  });

  it('home lab collection needs an own address inside the served pincodes', async () => {
    const c = api(w.c1.u);
    const base = { type: 'lab', mode: 'home', labTestIds: [w.tests[0]!.id], patientId: w.c1.self.id, startsAt: at(day(2), '08:00') };
    expect((await c.post('/v1/bookings', base)).body.error.code).toBe('address_required');
    expect((await c.post('/v1/bookings', { ...base, addressId: w.c2.addr.id })).statusCode).toBe(404);
    const far = await prisma.address.create({ data: { userId: w.c1.u.id, label: 'Office', line1: 'x', area: 'Aluva', city: 'Kochi', pincode: '683101' } });
    expect((await c.post('/v1/bookings', { ...base, addressId: far.id })).body.error.code).toBe('pincode_not_served');
    expect((await c.post('/v1/bookings', { ...base, addressId: w.c1.addr.id })).statusCode).toBe(201);
  });

  it('booking a paused partner fails; inactive providers are not found', async () => {
    await prisma.hospital.update({ where: { id: w.A.h.id }, data: { status: 'paused' } });
    expect((await api(w.c1.u).post('/v1/bookings', { type: 'doctor', mode: 'clinic', providerId: w.docA.p.id, patientId: w.c1.self.id, startsAt: at(day(2), '10:00') })).body.error.code).toBe('provider_unavailable');
    await prisma.provider.update({ where: { id: w.docB.p.id }, data: { status: 'inactive' } });
    expect((await api(w.c1.u).post('/v1/bookings', { type: 'doctor', mode: 'clinic', providerId: w.docB.p.id, patientId: w.c1.self.id, startsAt: at(day(2), '10:00') })).statusCode).toBe(404);
  });

  it('a leave blocks the slot', async () => {
    await prisma.leave.create({ data: { providerId: w.docA.p.id, from: new Date(at(day(2), '00:00')), to: new Date(at(day(3), '00:00')) } });
    expect((await api(w.c1.u).post('/v1/bookings', { type: 'doctor', mode: 'clinic', providerId: w.docA.p.id, patientId: w.c1.self.id, startsAt: at(day(2), '10:00') })).body.error.code).toBe('slot_unavailable');
  });

  it('a taken perSlot=1 slot is refused (409 slot_full); payment_failed frees it', async () => {
    const b = await doctorBooking(w, {}, 'none');
    const r = await api(w.c2.u).post('/v1/bookings', { type: 'doctor', mode: 'clinic', providerId: w.docA.p.id, patientId: w.c2.self.id, startsAt: at(day(2), '10:00') });
    expect(r.statusCode).toBe(409);
    expect(r.body.error.code).toBe('slot_full');
    await api(w.c1.u).post('/v1/payments/test/complete', { bookingId: b.id, outcome: 'failed' });
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).status).toBe('payment_failed');
    expect((await api(w.c2.u).post('/v1/bookings', { type: 'doctor', mode: 'clinic', providerId: w.docA.p.id, patientId: w.c2.self.id, startsAt: at(day(2), '10:00') })).statusCode).toBe(201);
  });
});

describe('list and detail', () => {
  it('upcoming vs past, own only, with detail timeline and payments', async () => {
    const b = await doctorBooking(w);
    const old = await doctorBooking(w, { date: day(3) });
    await prisma.booking.update({ where: { id: old.id }, data: { status: 'completed' } });
    await doctorBooking(w, { customer: w.c2, time: '12:00' });
    const up = await api(w.c1.u).get('/v1/bookings', { query: { status: 'upcoming' } });
    expect(up.body.items.map((x: any) => x.id)).toEqual([b.id]);
    const past = await api(w.c1.u).get('/v1/bookings', { query: { status: 'past' } });
    expect(past.body.items.map((x: any) => x.id)).toEqual([old.id]);
    const d = await api(w.c1.u).get(`/v1/bookings/${b.id}`);
    expect(d.body.timeline.map((e: any) => e.to)).toEqual(['pending_payment', 'confirmed']);
    expect(d.body.payments[0]).toMatchObject({ status: 'captured', amountPaise: 51900 });
    expect(d.body.nextActions).toEqual(expect.arrayContaining(['cancelled_by_patient', 'rescheduled']));
    expect((await api(w.c2.u).get(`/v1/bookings/${b.id}`)).statusCode).toBe(404);
  });

  it('pagination with cursor', async () => {
    for (const t of ['09:00', '09:15', '09:30']) await doctorBooking(w, { time: t });
    const p1 = await api(w.c1.u).get('/v1/bookings', { query: { limit: 2 } });
    expect(p1.body.items).toHaveLength(2);
    const p2 = await api(w.c1.u).get('/v1/bookings', { query: { limit: 2, cursor: p1.body.nextCursor } });
    expect(p2.body.items).toHaveLength(1);
    expect(p2.body.nextCursor).toBeNull();
  });
});

describe('cancel (refund windows)', () => {
  const cancelAt = async (hoursBefore: number) => {
    const b = await doctorBooking(w);
    clock.set(new Date(b.startsAt.getTime() - hoursBefore * 3_600_000));
    const pre = await api(w.c1.u).post(`/v1/bookings/${b.id}/cancel`, {}, { query: { preview: 1 } });
    const r = await api(w.c1.u).post(`/v1/bookings/${b.id}/cancel`, { reason: 'plans changed' });
    clock.reset();
    return { b, pre: pre.body.preview, r };
  };

  it('≥ 4h: full fee back, platform fee kept', async () => {
    const { b, pre, r } = await cancelAt(5);
    expect(pre).toMatchObject({ refundPaise: 50000, percent: 100, rule: 'patient_4h_plus' });
    expect(r.body).toMatchObject({ refundPaise: 50000, booking: { status: 'cancelled_by_patient', cancelReason: 'plans changed' } });
    const ref = await prisma.refund.findFirstOrThrow({ where: { bookingId: b.id } });
    expect(ref).toMatchObject({ amountPaise: 50000, status: 'processed', rule: 'patient_4h_plus' });
    expect(ref.utr).toBeTruthy();
    const bal = await assertLedgerBalanced(b.id);
    expect(bal).toEqual({ ledger: 1900, gateway: 1900 });
    expect(await prisma.notification.count({ where: { kind: 'refund_sent', userId: w.c1.u.id } })).toBe(1);
  });

  it('1–4h: half the fee', async () => {
    const { b, pre, r } = await cancelAt(2);
    expect(pre).toMatchObject({ refundPaise: 25000, percent: 50 });
    expect(r.body.refundPaise).toBe(25000);
    const bal = await assertLedgerBalanced(b.id);
    expect(bal.ledger).toBe(bal.gateway);
    // Partner keeps half the fee minus commission/GST/TDS on that half.
    const partner = await prisma.ledgerEntry.aggregate({ where: { bookingId: b.id, account: 'partner' }, _sum: { amountPaise: true } });
    expect(partner._sum.amountPaise).toBe(25000 - 2500 - 450);
  });

  it('< 1h: nothing back', async () => {
    const { b, pre, r } = await cancelAt(0.5);
    expect(pre).toMatchObject({ refundPaise: 0, percent: 0, rule: 'patient_under_1h' });
    expect(r.body.refundPaise).toBe(0);
    expect(await prisma.refund.count({ where: { bookingId: b.id } })).toBe(0);
  });

  it('a pending_payment booking cancels with no refund; a late capture is refunded in full', async () => {
    const b = await doctorBooking(w, {}, 'none');
    await api(w.c1.u).post(`/v1/bookings/${b.id}/cancel`, {});
    const p = await api(w.c1.u).post('/v1/payments/test/complete', { bookingId: b.id });
    expect(p.body.bookingStatus).toBe('cancelled_by_patient');
    const ref = await prisma.refund.findFirstOrThrow({ where: { bookingId: b.id } });
    expect(ref).toMatchObject({ amountPaise: 51900, rule: 'late_capture' });
    expect(await assertLedgerBalanced(b.id)).toEqual({ ledger: 0, gateway: 0 });
  });

  it('cannot cancel twice or after completion; cannot cancel someone else\'s', async () => {
    const b = await doctorBooking(w);
    expect((await api(w.c2.u).post(`/v1/bookings/${b.id}/cancel`, {})).statusCode).toBe(404);
    await api(w.c1.u).post(`/v1/bookings/${b.id}/cancel`, {});
    const again = await api(w.c1.u).post(`/v1/bookings/${b.id}/cancel`, {});
    expect(again.statusCode).toBe(409);
    expect(again.body.error.code).toBe('invalid_transition');
  });
});

describe('reschedule', () => {
  it('video/lab/clinic: free once up to 2h before; payment and ledger move to the new booking', async () => {
    const b = await doctorBooking(w, { mode: 'video' });
    const r = await api(w.c1.u).post(`/v1/bookings/${b.id}/reschedule`, { startsAt: at(day(3), '19:30') });
    expect(r.statusCode).toBe(200);
    const nb = r.body.booking;
    expect(nb).toMatchObject({ status: 'confirmed', rescheduledFromId: b.id, rescheduleCount: 1, totalPaise: 41900 });
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).status).toBe('rescheduled');
    expect(await prisma.payment.count({ where: { bookingId: nb.id } })).toBe(1);
    expect(await assertLedgerBalanced(nb.id)).toEqual({ ledger: 41900, gateway: 41900 });
    expect(await assertLedgerBalanced(b.id)).toEqual({ ledger: 0, gateway: 0 });
    // Second reschedule refused.
    const again = await api(w.c1.u).post(`/v1/bookings/${nb.id}/reschedule`, { startsAt: at(day(4), '19:30') });
    expect(again.body.error.code).toBe('reschedule_limit');
    // The old slot is free again.
    expect((await api(w.c2.u).post('/v1/bookings/quote', { type: 'doctor', mode: 'video', providerId: w.docA.p.id, patientId: w.c2.self.id, startsAt: b.startsAt.toISOString() })).statusCode).toBe(200);
  });

  it('closes 2 hours before the start', async () => {
    const b = await labBooking(w);
    clock.set(new Date(b.startsAt.getTime() - 90 * 60_000));
    const r = await api(w.c1.u).post(`/v1/bookings/${b.id}/reschedule`, { startsAt: at(day(3), '08:00') });
    expect(r.body.error.code).toBe('reschedule_too_late');
  });

  it('new time must be a free slot', async () => {
    const b = await doctorBooking(w);
    await doctorBooking(w, { customer: w.c2, time: '11:00' });
    const r = await api(w.c1.u).post(`/v1/bookings/${b.id}/reschedule`, { startsAt: at(day(2), '11:00') });
    expect(r.statusCode).toBe(409);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).status).toBe('confirmed');
  });
});

describe('review', () => {
  it('only after completion, once; updates the provider rating', async () => {
    const b = await doctorBooking(w);
    expect((await api(w.c1.u).post(`/v1/bookings/${b.id}/review`, { rating: 5 })).body.error.code).toBe('not_completed');
    await prisma.booking.update({ where: { id: b.id }, data: { status: 'completed' } });
    expect((await api(w.c1.u).post(`/v1/bookings/${b.id}/review`, { rating: 4, text: 'Good' })).statusCode).toBe(201);
    expect((await api(w.c1.u).post(`/v1/bookings/${b.id}/review`, { rating: 4 })).statusCode).toBe(409);
    expect((await prisma.provider.findUniqueOrThrow({ where: { id: w.docA.p.id } }))).toMatchObject({ ratingAvg: 4, ratingCount: 1 });
    expect((await api(w.c2.u).post(`/v1/bookings/${b.id}/review`, { rating: 1 })).statusCode).toBe(404);
    expect((await api(w.c1.u).post(`/v1/bookings/${b.id}/review`, { rating: 6 })).statusCode).toBe(400);
  });
});

describe('video token', () => {
  it('opens 10 min before; customer joining moves to waiting_room; doctor gets a host token; others cannot', async () => {
    const b = await doctorBooking(w, { mode: 'video' });
    const early = await api(w.c1.u).get(`/v1/bookings/${b.id}/video-token`);
    expect(early.statusCode).toBe(425);
    expect(early.body.error.code).toBe('too_early');
    clock.set(new Date(b.startsAt.getTime() - 9 * 60_000));
    const c = await api(w.c1.u).get(`/v1/bookings/${b.id}/video-token`);
    expect(c.statusCode).toBe(200);
    expect(c.body).toMatchObject({ role: 'guest', roomId: expect.stringMatching(/^room_/) });
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).status).toBe('waiting_room');
    const d = await api(w.docA.u).get(`/v1/bookings/${b.id}/video-token`);
    expect(d.body.role).toBe('host');
    expect((await api(w.docA2.u).get(`/v1/bookings/${b.id}/video-token`)).statusCode).toBe(404);
    expect((await api(w.c2.u).get(`/v1/bookings/${b.id}/video-token`)).statusCode).toBe(404);
    const clinic = await doctorBooking(w);
    expect((await api(w.c1.u).get(`/v1/bookings/${clinic.id}/video-token`)).body.error.code).toBe('not_video');
  });
});

describe('notifications', () => {
  it('in-app list matches messages; mark read', async () => {
    await doctorBooking(w);
    const n = await api(w.c1.u).get('/v1/notifications');
    expect(n.body.items[0]).toMatchObject({ kind: 'booking_confirmed', readAt: null });
    expect(n.body.unread).toBe(1);
    await api(w.c1.u).post('/v1/notifications/read', { all: true });
    expect((await api(w.c1.u).get('/v1/notifications')).body.unread).toBe(0);
    expect(fakeMsg().sent).toHaveLength(0); // outbox not yet delivered
  });
});

export { bookVia };

describe('list: record links for past bookings', () => {
  it('prescriptionId, dietPlanId and labReportId (null when none; lab report only once ready)', async () => {
    const d = await doctorBooking(w);
    await api(w.sA.desk).post(`/v1/desk/bookings/${d.id}/check-in`, {});
    await api(w.docA.u).post(`/v1/doctor/bookings/${d.id}/start`);
    const rx = await api(w.docA.u).post(`/v1/doctor/bookings/${d.id}/prescription`, { diagnosis: 'Flu', medicines: [] });
    const t = await doctorBooking(w, { provider: w.dietA.p, mode: 'video' });
    await api(w.dietA.u).post(`/v1/doctor/bookings/${t.id}/start`);
    const plan = await api(w.dietA.u).post(`/v1/doctor/bookings/${t.id}/diet-plan`, { goals: 'x', weekPlan: {} });
    const l = await labBooking(w, { mode: 'lab_visit', time: '10:00' });
    await api(w.sL.lab).post(`/v1/desk/bookings/${l.id}/check-in`, {});
    await api(w.sL.lab).post(`/v1/lab/bookings/${l.id}/status`, { to: 'sample_collected' });
    const plain = await doctorBooking(w, { time: '12:00' });
    const by = async () => new Map((await api(w.c1.u).get('/v1/bookings')).body.items.map((x: any) => [x.id, x]));
    let m = await by();
    expect(m.get(d.id)).toMatchObject({ prescriptionId: rx.body.id, dietPlanId: null, labReportId: null });
    expect(m.get(t.id)).toMatchObject({ prescriptionId: null, dietPlanId: plan.body.id });
    expect(m.get(l.id)).toMatchObject({ labReportId: null }); // processing: not viewable yet
    expect(m.get(plain.id)).toMatchObject({ prescriptionId: null, dietPlanId: null, labReportId: null });
    const rep = await api(w.sL.lab).post(`/v1/lab/bookings/${l.id}/report`, { fileBase64: Buffer.from('x').toString('base64'), summary: { inRange: 1, flagged: 0 } });
    m = await by();
    expect(m.get(l.id)).toMatchObject({ labReportId: rep.body.report.id });
  });
});
