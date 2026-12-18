import { beforeEach, describe, expect, it } from 'vitest';
import { api, at, day, clock, prisma, resetDb, getApp, makeWorld, doctorBooking, labBooking, type World } from './helpers.js';

let w: World;
beforeEach(async () => { await resetDb(); await getApp(); w = await makeWorld(); });

describe('front desk', () => {
  it('queue for a date: own hospital, ordered, with counts and phone', async () => {
    const a = await doctorBooking(w, { time: '09:15' });
    const b = await doctorBooking(w, { time: '09:00', customer: w.c2 });
    await doctorBooking(w, { provider: w.docB.p });
    await doctorBooking(w, { time: '09:30' }, 'none'); // pending payment: hidden
    const q = await api(w.sA.desk).get('/v1/desk/queue', { query: { date: day(2) } });
    expect(q.body.items.map((x: any) => x.id)).toEqual([b.id, a.id]);
    expect(q.body.items[0].customerPhone).toBe(w.c2.u.phone);
    expect(q.body.counts.confirmed).toBe(2);
    expect((await api(w.sA.desk).get('/v1/desk/queue', { query: { date: day(2), providerId: w.docA2.p.id } })).body.items).toHaveLength(0);
    expect((await api(w.sB.desk).get('/v1/desk/queue', { query: { date: day(2) } })).body.items).toHaveLength(1);
    expect((await api(w.docA.u).get('/v1/desk/queue')).statusCode).toBe(403);
  });

  it('walk-in: finds or creates the customer by phone and takes the next free slot today (or a given time)', async () => {
    const d = api(w.sA.desk);
    const r = await d.post('/v1/desk/bookings', { phone: '+919845111111', name: 'Walk In', providerId: w.docA.p.id, startsAt: at(day(1), '09:00') });
    expect(r.statusCode).toBe(201);
    expect(r.body.booking).toMatchObject({ status: 'confirmed', payMode: 'at_clinic', tokenNo: 1, notes: 'Walk-in' });
    const u = await prisma.user.findUniqueOrThrow({ where: { phone: '+919845111111' } });
    expect(u.role).toBe('customer');
    // Same phone, same name: reuses the patient.
    const r2 = await d.post('/v1/desk/bookings', { phone: '+919845111111', name: 'walk in', providerId: w.docA.p.id, startsAt: at(day(1), '09:15') });
    expect(r2.body.booking.patientId).toBe(r.body.booking.patientId);
    expect(r2.body.booking.tokenNo).toBe(2);
    // Staff phone refused; other hospital's doctor refused.
    expect((await d.post('/v1/desk/bookings', { phone: w.sB.admin.phone, name: 'x', providerId: w.docA.p.id, startsAt: at(day(1), '09:30') })).body.error.code).toBe('not_a_customer');
    expect((await d.post('/v1/desk/bookings', { phone: '+919845111112', name: 'x', providerId: w.docB.p.id, startsAt: at(day(1), '09:30') })).statusCode).toBe(403);
  });

  it('walk-in without a time takes the first free slot today, or says none is left', async () => {
    clock.set(new Date(at(day(0), '08:00')));
    const r = await api(w.sA.desk).post('/v1/desk/bookings', { phone: '+919845111113', name: 'Early', providerId: w.docA.p.id });
    expect(r.body.booking.startsAt).toBe(at(day(0), '09:00'));
    clock.set(new Date(at(day(0), '13:30')));
    expect((await api(w.sA.desk).post('/v1/desk/bookings', { phone: '+919845111114', name: 'Late', providerId: w.docA.p.id })).body.error.code).toBe('no_slot_today');
  });

  it('check-in with pay at clinic records the cash; reschedule by desk has no free-once limit', async () => {
    const b = await doctorBooking(w, { payMode: 'at_clinic' });
    const r = await api(w.sA.desk).post(`/v1/desk/bookings/${b.id}/reschedule`, { startsAt: at(day(3), '09:00') });
    expect(r.statusCode).toBe(200);
    const r2 = await api(w.sA.desk).post(`/v1/desk/bookings/${r.body.booking.id}/reschedule`, { startsAt: at(day(4), '09:00') });
    expect(r2.statusCode).toBe(200);
    const c = await api(w.sA.desk).post(`/v1/desk/bookings/${r2.body.booking.id}/check-in`, { paidAtClinic: true });
    expect(c.body.booking).toMatchObject({ status: 'checked_in', paidAtClinic: true });
    expect(await prisma.ledgerEntry.count({ where: { bookingId: r2.body.booking.id, kind: 'adjustment' } })).toBe(1);
    expect((await api(w.sB.desk).post(`/v1/desk/bookings/${b.id}/reschedule`, { startsAt: at(day(5), '09:00') })).statusCode).toBe(403);
  });
});

describe('doctor', () => {
  it('queue: own bookings only, with share-grant flag', async () => {
    const b = await doctorBooking(w, { date: day(0), time: '12:45' }).catch(async () => doctorBooking(w, { date: day(1) }));
    await doctorBooking(w, { provider: w.docA2.p, date: day(1), time: '09:00' });
    const q = await api(w.docA.u).get('/v1/doctor/queue', { query: { date: new Date(b.startsAt.getTime() + 330 * 60_000).toISOString().slice(0, 10) } });
    expect(q.body.items.map((x: any) => x.id)).toEqual([b.id]);
    expect(q.body.items[0].canSeeHistory).toBe(true);
    expect((await api(w.sA.desk).get('/v1/doctor/queue')).statusCode).toBe(403);
    expect((await api(w.docA.u).get('/v1/doctor/me')).body.id).toBe(w.docA.p.id);
  });

  it('history only with a ShareGrant; consent off removes it', async () => {
    await doctorBooking(w);
    const h = await api(w.docA.u).get(`/v1/doctor/patients/${w.c1.self.id}/history`);
    expect(h.statusCode).toBe(200);
    expect(h.body.patient.name).toBe('Ravi Kumar');
    expect((await api(w.docA2.u).get(`/v1/doctor/patients/${w.c1.self.id}/history`)).body.error.code).toBe('no_share_grant');
    expect((await api(w.docB.u).get(`/v1/doctor/patients/${w.c1.self.id}/history`)).statusCode).toBe(403);
    await api(w.c1.u).put('/v1/me/consents', { shareReports: false });
    expect((await api(w.docA.u).get(`/v1/doctor/patients/${w.c1.self.id}/history`)).statusCode).toBe(403);
  });

  it('no ShareGrant when the customer has consent off at booking time', async () => {
    await api(w.c1.u).put('/v1/me/consents', { shareReports: false });
    await doctorBooking(w);
    expect(await prisma.shareGrant.count()).toBe(0);
  });

  it('prescription: during/after consult, once, PDF stored, patient notified and can read it', async () => {
    const b = await doctorBooking(w);
    const body = { diagnosis: 'Viral fever', medicines: [{ name: 'Paracetamol 650', dose: '1 tab', frequency: 'TID', days: 3 }], tests: ['CBC'], followUpInDays: 7, advice: 'Rest' };
    expect((await api(w.docA.u).post(`/v1/doctor/bookings/${b.id}/prescription`, body)).body.error.code).toBe('not_in_consult');
    await api(w.sA.desk).post(`/v1/desk/bookings/${b.id}/check-in`, {});
    await api(w.docA.u).post(`/v1/doctor/bookings/${b.id}/start`);
    const r = await api(w.docA.u).post(`/v1/doctor/bookings/${b.id}/prescription`, body);
    expect(r.statusCode).toBe(201);
    expect((await api(w.docA.u).post(`/v1/doctor/bookings/${b.id}/prescription`, body)).statusCode).toBe(409);
    expect(await prisma.notification.count({ where: { kind: 'prescription_ready' } })).toBe(1);
    const rx = await api(w.c1.u).get(`/v1/prescriptions/${r.body.id}`);
    expect(rx.body).toMatchObject({ diagnosis: 'Viral fever', followUpInDays: 7, hasPdf: true, provider: { name: 'Dr. Anjali Menon' } });
    expect((await api(w.c2.u).get(`/v1/prescriptions/${r.body.id}`)).statusCode).toBe(404);
    expect((await api(w.sB.admin).get(`/v1/prescriptions/${r.body.id}`)).statusCode).toBe(404);
    const file = await api(w.c1.u).get(`/v1/reports/${r.body.id}/file`);
    const url = new URL(file.body.url);
    const pdf = await (await getApp()).inject({ method: 'GET', url: url.pathname + url.search });
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.rawPayload.subarray(0, 8).toString()).toBe('%PDF-1.4');
    // Signed URL expires after 5 minutes.
    const exp = Number(url.searchParams.get('exp'));
    expect(exp * 1000 - Date.now()).toBeLessThanOrEqual(300_000);
    const bad = await (await getApp()).inject({ method: 'GET', url: url.pathname + url.search.replace(/sig=[^&]+/, 'sig=00000000000000000000000000000000') });
    expect(bad.statusCode).toBe(403);
    // Dietitians cannot write prescriptions.
    expect((await api(w.dietA.u).post(`/v1/doctor/bookings/${b.id}/prescription`, body)).statusCode).toBe(403);
  });

  it('diet plan by the dietitian with linked videos', async () => {
    const v = await prisma.dietVideo.create({ data: { title: 'Ragi', dishName: 'Ragi', region: 'Karnataka', youtubeId: 'abcdefghijk', durationSec: 60, published: true } });
    const b = await doctorBooking(w, { provider: w.dietA.p, mode: 'video' });
    await api(w.dietA.u).post(`/v1/doctor/bookings/${b.id}/start`);
    const r = await api(w.dietA.u).post(`/v1/doctor/bookings/${b.id}/diet-plan`, { goals: 'Lose 4 kg', weekPlan: { Monday: [{ meal: 'Breakfast', items: ['Ragi dosa'] }] }, videoIds: [v.id] });
    expect(r.statusCode).toBe(201);
    const plan = await api(w.c1.u).get('/v1/diet/plan');
    expect(plan.body.plan).toMatchObject({ goals: 'Lose 4 kg', videos: [expect.objectContaining({ youtubeUrl: 'https://www.youtube.com/watch?v=abcdefghijk' })] });
    expect((await api(w.dietA.u).post(`/v1/doctor/bookings/${b.id}/diet-plan`, { goals: 'x', weekPlan: {}, videoIds: ['nope'] })).statusCode).toBe(409);
    expect((await api(w.docA.u).post(`/v1/doctor/bookings/${b.id}/diet-plan`, { goals: 'x', weekPlan: {} })).statusCode).toBe(403);
  });

  it('own leave: 409 with affected bookings, apply cancels', async () => {
    const b = await doctorBooking(w);
    const body = { from: at(day(2), '00:00'), to: at(day(2), '23:59'), reason: 'Sick' };
    expect((await api(w.docA.u).post('/v1/doctor/leave', body)).statusCode).toBe(409);
    const ok = await api(w.docA.u).post('/v1/doctor/leave', body, { query: { apply: 'true' } });
    expect(ok.body.cancelledBookingIds).toEqual([b.id]);
    expect((await api(w.sA.desk).post('/v1/doctor/leave', body)).statusCode).toBe(403);
  });
});

describe('lab desk and collector', () => {
  it('lab bookings list: own lab only, date/status filters, tests and address', async () => {
    const b = await labBooking(w);
    await labBooking(w, { mode: 'lab_visit', time: '10:00' });
    const r = await api(w.sL.lab).get('/v1/lab/bookings', { query: { date: day(2) } });
    expect(r.body.items).toHaveLength(2);
    const home = r.body.items.find((x: any) => x.id === b.id);
    expect(home.labTests[0].name).toBe('Complete Blood Count');
    expect(home.address.pincode).toBe('682020');
    expect((await api(w.sL.lab).get('/v1/lab/bookings', { query: { status: 'report_ready' } })).body.items).toHaveLength(0);
    expect((await api(w.sA.lab).get('/v1/lab/bookings')).body.items).toHaveLength(0);
    expect((await api(w.sL.collector).get('/v1/lab/bookings')).statusCode).toBe(403);
    expect((await api(w.sL.lab).get('/v1/lab/collectors')).body.items).toHaveLength(2);
  });

  it('collector today: only own assigned visits today, with fasting hours and phone', async () => {
    clock.set(new Date(at(day(0), '05:00')));
    const b = await labBooking(w, { date: day(0), time: '08:00' });
    await api(w.sL.lab).post(`/v1/lab/bookings/${b.id}/assign`, { collectorUserId: w.sL.collector.id });
    const t = await api(w.sL.collector).get('/v1/lab/collector/today');
    expect(t.body.items.map((x: any) => x.id)).toEqual([b.id]);
    expect(t.body.items[0].customerPhone).toBe(w.c1.u.phone);
    expect((await api(w.sL.collector2).get('/v1/lab/collector/today')).body.items).toHaveLength(0);
    expect((await api(w.sL.lab).get('/v1/lab/collector/today')).statusCode).toBe(403);
  });

  it('report upload by fileKey must be the lab\'s own upload', async () => {
    const b = await labBooking(w, { mode: 'lab_visit', time: '10:00' });
    await api(w.sL.lab).post(`/v1/desk/bookings/${b.id}/check-in`, {});
    await api(w.sL.lab).post(`/v1/lab/bookings/${b.id}/status`, { to: 'sample_collected' });
    expect((await api(w.sL.lab).post(`/v1/lab/bookings/${b.id}/report`, { fileKey: `lab_report/${w.A.h.id}/x.pdf`, summary: { inRange: 1, flagged: 0 } })).statusCode).toBe(403);
    const p = await api(w.sL.lab).post('/v1/uploads/presign', { purpose: 'lab_report', contentType: 'application/pdf' });
    expect((await api(w.sL.lab).post(`/v1/lab/bookings/${b.id}/report`, { fileKey: p.body.key, summary: { inRange: 1, flagged: 0 } })).body.booking.status).toBe('report_ready');
    expect((await api(w.sA.lab).post(`/v1/lab/bookings/${b.id}/report`, { fileKey: p.body.key, summary: { inRange: 1, flagged: 0 } })).statusCode).toBe(403);
    // Reports list for the customer
    const reps = await api(w.c1.u).get('/v1/reports');
    expect(reps.body.items[0]).toMatchObject({ kind: 'lab_report', title: 'Complete Blood Count', summary: { inRange: 1, flagged: 0 } });
  });
});
