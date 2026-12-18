/** Gaps closed for the partner web: bank linking, onboarding drafts, pay-at-clinic method, extra tokens, filters, collector arrived. */
import { beforeEach, describe, expect, it } from 'vitest';
import { api, at, day, clock, prisma, resetDb, getApp, makeWorld, doctorBooking, labBooking, fakeGw, type World } from './helpers.js';

let w: World;
beforeEach(async () => { await resetDb(); await getApp(); w = await makeWorld(); });
const BANK = { accountHolder: 'Alpha Hospital Pvt Ltd', accountNumber: '50100123456789', ifsc: 'hdfc0001234' };

describe('bank account linking (onboarding step 5)', () => {
  it('creates the Route linked account and stores only the id, bank name and last 4 digits', async () => {
    await prisma.hospital.update({ where: { id: w.A.h.id }, data: { bankAccountRef: null, status: 'draft' } });
    const r = await api(w.sA.admin).put('/v1/hospital/onboarding/5', { gstin: '32AABCP1234F1Z5', pan: 'AABCP1234F', bank: BANK });
    expect(r.statusCode).toBe(200);
    expect(r.body.hospital).toMatchObject({ bankLinked: true, bankName: 'HDFC Bank', bankLast4: '6789' });
    const h = await prisma.hospital.findUniqueOrThrow({ where: { id: w.A.h.id } });
    expect(h.bankAccountRef).toMatch(/^acc_fake/);
    // The full number is nowhere in the database or in the gateway call log.
    const dump = JSON.stringify(await Promise.all([prisma.hospital.findMany(), prisma.auditLog.findMany(), prisma.idempotencyRecord.findMany()]));
    expect(dump).not.toContain(BANK.accountNumber);
    expect(JSON.stringify(fakeGw().calls)).not.toContain(BANK.accountNumber);
    expect(fakeGw().calls.find((c) => c.op === 'linked_account')!.args).toMatchObject({ existing: null, last4: '6789', ifsc: 'HDFC0001234' });
    // Updating the bank keeps the same linked account.
    await api(w.sA.admin).put('/v1/hospital/onboarding/5', { gstin: '32AABCP1234F1Z5', pan: 'AABCP1234F', bank: { ...BANK, accountNumber: '000011112222', ifsc: 'SBIN0000001' } });
    const h2 = await prisma.hospital.findUniqueOrThrow({ where: { id: w.A.h.id } });
    expect(h2).toMatchObject({ bankAccountRef: h.bankAccountRef, bankName: 'State Bank of India', bankLast4: '2222' });
    const list = (await api(w.uh.ops).get('/v1/admin/partners')).body.items;
    expect(list.find((x: any) => x.id === w.A.h.id)).toMatchObject({ bankLinked: true, bankLast4: '2222' });
    await prisma.hospital.update({ where: { id: w.B.h.id }, data: { bankAccountRef: null } });
    expect((await api(w.uh.ops).get('/v1/admin/partners')).body.items.find((x: any) => x.id === w.B.h.id)).toMatchObject({ bankLinked: false, bankLast4: null });
    const d = await api(w.uh.ops).get(`/v1/admin/partners/${w.A.h.id}`);
    expect(d.body).toMatchObject({ bankLinked: true, bankName: 'State Bank of India', bankLast4: '2222', bankLinkedAt: expect.any(String) });
  });

  it('validates IFSC / account number; a gateway failure is 502 bank_link_failed and nothing is stored', async () => {
    const a = api(w.sA.admin);
    expect((await a.put('/v1/hospital/onboarding/5', { gstin: '32AABCP1234F1Z5', pan: 'AABCP1234F', bank: { ...BANK, ifsc: 'HDFC1234' } })).body.error.code).toBe('validation_error');
    expect((await a.put('/v1/hospital/onboarding/5', { gstin: '32AABCP1234F1Z5', pan: 'AABCP1234F', bank: { ...BANK, accountNumber: '12ab' } })).body.error.code).toBe('validation_error');
    fakeGw().failLinking = true;
    const r = await a.put('/v1/hospital/onboarding/5', { gstin: '32AABCP1234F1Z5', pan: 'AABCP1234F', bank: BANK });
    expect(r.statusCode).toBe(502);
    expect(r.body.error.code).toBe('bank_link_failed');
    expect(JSON.stringify(r.body)).not.toContain(BANK.accountNumber);
    fakeGw().failLinking = false;
  });
});

describe('onboarding drafts', () => {
  it('?draft=1 saves partial data without validation, survives across devices, never keeps an account number; the real save clears it', async () => {
    const a = api(w.sA.admin);
    const d = await a.put('/v1/hospital/onboarding/5', { gstin: '32AAB', bank: { accountHolder: 'Alpha', accountNumber: '50100123456789' } }, { query: { draft: 1 } });
    expect(d.statusCode).toBe(200);
    expect(d.body.drafts['5']).toEqual({ gstin: '32AAB', bank: { accountHolder: 'Alpha', accountLast4: '6789' } });
    expect(JSON.stringify(await prisma.hospital.findUniqueOrThrow({ where: { id: w.A.h.id } }))).not.toContain('50100123456789');
    // another device (a second admin) sees the same draft
    const other = await prisma.user.create({ data: { role: 'hospital_admin', hospitalId: w.A.h.id, phone: '+919811188888' } });
    expect((await api(other).get('/v1/hospital/onboarding')).body.drafts['5'].gstin).toBe('32AAB');
    await a.put('/v1/hospital/onboarding/1', { name: 'half' }, { query: { draft: 'true' } });
    await a.put('/v1/hospital/onboarding/5', { gstin: '32AABCP1234F1Z5', pan: 'AABCP1234F' });
    const after = (await a.get('/v1/hospital/onboarding')).body.drafts;
    expect(after['5']).toBeUndefined();
    expect(after['1']).toEqual({ name: 'half' });
    expect((await api(w.sB.admin).get('/v1/hospital/onboarding')).body.drafts).toEqual({});
  });
});

describe('pay-at-clinic method', () => {
  it('is stored on the booking and the ledger, and settlements split clinic collections by method', async () => {
    const pw = (await import('../src/services/settlements.js')).previousWeek();
    const date = new Date(pw.from.getTime() + 86_400_000 + 6 * 3_600_000).toISOString().slice(0, 10);
    clock.set(new Date(pw.from.getTime() - 86_400_000));
    const b1 = await doctorBooking(w, { date, time: '10:00', payMode: 'at_clinic' });
    const b2 = await doctorBooking(w, { date, time: '10:15', payMode: 'at_clinic' });
    clock.set(b1.startsAt);
    const r = await api(w.sA.desk).post(`/v1/desk/bookings/${b1.id}/check-in`, { paidAtClinic: true, method: 'upi' });
    expect(r.body.booking).toMatchObject({ paidAtClinic: true, clinicPayMethod: 'upi' });
    await api(w.sA.desk).post(`/v1/desk/bookings/${b2.id}/check-in`, { paidAtClinic: true });
    for (const id of [b1.id, b2.id]) { await api(w.docA.u).post(`/v1/doctor/bookings/${id}/start`); await api(w.docA.u).post(`/v1/doctor/bookings/${id}/complete`); }
    clock.reset();
    expect((await prisma.ledgerEntry.findFirstOrThrow({ where: { bookingId: b1.id, kind: 'adjustment' } })).method).toBe('upi');
    expect((await prisma.ledgerEntry.findFirstOrThrow({ where: { bookingId: b2.id, kind: 'adjustment' } })).method).toBe('cash');
    const run = await api(w.uh.finance).post('/v1/admin/settlements/run', {});
    const s = run.body.created.find((x: any) => x.hospitalId === w.A.h.id);
    expect(s.clinicCollections).toEqual({ cash: 50000, upi: 50000, card: 0 });
    const csv = await api(w.sA.admin).get(`/v1/hospital/settlements/${s.id}/statement.csv`);
    expect(csv.body.split('\n')[0]).toContain('collected_at_clinic_by');
    expect(csv.body).toContain(',upi');
    expect((await api(w.sA.desk).post(`/v1/desk/bookings/${b1.id}/check-in`, { paidAtClinic: true, method: 'cheque' })).statusCode).toBe(400);
  });
});

describe('walk-in extra tokens (overbooking)', () => {
  it('today only, skips full slots, next token, marked extra, desk/admin only', async () => {
    clock.set(new Date(at(day(0), '09:30')));
    const first = await doctorBooking(w, { date: day(0), time: '10:00', payMode: 'at_clinic' });
    expect(first.tokenNo).toBe(1);
    const d = api(w.sA.desk);
    // The 10:00 slot is full; a normal walk-in at 10:00 is refused…
    expect((await d.post('/v1/desk/bookings', { phone: '+919845200001', name: 'Late Walker', providerId: w.docA.p.id, startsAt: at(day(0), '10:00') })).statusCode).toBe(409);
    // …an extra token is not.
    const x = await d.post('/v1/desk/bookings', { phone: '+919845200001', name: 'Late Walker', providerId: w.docA.p.id, startsAt: at(day(0), '10:00'), extraToken: true });
    expect(x.statusCode).toBe(201);
    expect(x.body.booking).toMatchObject({ isExtra: true, tokenNo: 2, status: 'confirmed', payMode: 'at_clinic', startsAt: at(day(0), '10:00') });
    const y = await d.post('/v1/desk/bookings', { phone: '+919845200002', name: 'Another', providerId: w.docA.p.id, extraToken: true });
    expect(y.body.booking.tokenNo).toBe(3);
    expect((await d.post('/v1/desk/bookings', { phone: '+919845200003', name: 'Tomorrow', providerId: w.docA.p.id, startsAt: at(day(1), '10:00'), extraToken: true })).body.error.code).toBe('extra_today_only');
    expect((await d.post('/v1/desk/bookings', { phone: '+919845200003', name: 'Online', providerId: w.docA.p.id, payMode: 'online', extraToken: true })).body.error.code).toBe('extra_pay_at_clinic');
    expect((await api(w.sA.admin).post('/v1/desk/bookings', { phone: '+919845200004', name: 'By admin', providerId: w.docA.p.id, extraToken: true })).statusCode).toBe(201);
    expect((await api(w.docA.u).post('/v1/desk/bookings', { phone: '+919845200005', name: 'x', providerId: w.docA.p.id, extraToken: true })).statusCode).toBe(403);
    expect((await d.post('/v1/desk/bookings', { phone: '+919845200006', name: 'x', providerId: w.docB.p.id, extraToken: true })).statusCode).toBe(403);
    // The extra booking flows through check-in like any other.
    expect((await d.post(`/v1/desk/bookings/${x.body.booking.id}/check-in`, { paidAtClinic: true, method: 'card' })).body.booking.status).toBe('checked_in');
    const q = await d.get('/v1/desk/queue', { query: { date: day(0) } });
    expect(q.body.items.map((b: any) => b.tokenNo).sort()).toEqual([1, 2, 3, 4]); // ordered by time, tokens unique
  });

  it('tokens never repeat under concurrency', async () => {
    clock.set(new Date(at(day(0), '08:00')));
    const res = await Promise.all(Array.from({ length: 8 }, (_, i) => api(w.sA.desk).post('/v1/desk/bookings', { phone: `+91984530000${i}`, name: `P${i}`, providerId: w.docA.p.id, extraToken: true })));
    expect(res.every((r) => r.statusCode === 201)).toBe(true);
    expect(new Set(res.map((r) => r.body.booking.tokenNo)).size).toBe(8);
  });
});

describe('filters and leave list', () => {
  it('/hospital/bookings?providerId and /hospital/providers?status', async () => {
    const a = await doctorBooking(w);
    await doctorBooking(w, { provider: w.docA2.p });
    expect((await api(w.sA.admin).get('/v1/hospital/bookings', { query: { providerId: w.docA.p.id } })).body.items.map((b: any) => b.id)).toEqual([a.id]);
    await prisma.provider.update({ where: { id: w.docA2.p.id }, data: { status: 'on_leave' } });
    expect((await api(w.sA.admin).get('/v1/hospital/providers', { query: { status: 'on_leave' } })).body.items.map((p: any) => p.id)).toEqual([w.docA2.p.id]);
  });

  it('GET leave lists current/upcoming; DELETE only before it starts; scoped', async () => {
    const a = api(w.sA.admin);
    const future = await a.post(`/v1/hospital/providers/${w.docA.p.id}/leave`, { from: at(day(5), '00:00'), to: at(day(6), '00:00'), reason: 'Conference' });
    const running = await prisma.leave.create({ data: { providerId: w.docA.p.id, from: new Date(Date.now() - 3_600_000), to: new Date(Date.now() + 3_600_000) } });
    await prisma.leave.create({ data: { providerId: w.docA.p.id, from: new Date('2026-01-01'), to: new Date('2026-01-02') } });
    const l = await a.get(`/v1/hospital/providers/${w.docA.p.id}/leave`);
    expect(l.body.items.map((x: any) => [x.id, x.started])).toEqual([[running.id, true], [future.body.id, false]]);
    expect((await a.del(`/v1/hospital/providers/${w.docA.p.id}/leave/${running.id}`)).body.error.code).toBe('leave_started');
    expect((await api(w.sB.admin).get(`/v1/hospital/providers/${w.docA.p.id}/leave`)).statusCode).toBe(403);
    expect((await api(w.sB.admin).del(`/v1/hospital/providers/${w.docA.p.id}/leave/${future.body.id}`)).statusCode).toBe(403);
    expect((await a.del(`/v1/hospital/providers/${w.docA.p.id}/leave/${future.body.id}`)).statusCode).toBe(200);
    expect((await a.del(`/v1/hospital/providers/${w.docA.p.id}/leave/${future.body.id}`)).statusCode).toBe(404);
  });
});

describe('collector arrived', () => {
  it('on_way → arrived → sample_collected, customer notified; optional; not in the lab-visit flow', async () => {
    const b = await labBooking(w);
    await api(w.sL.lab).post(`/v1/lab/bookings/${b.id}/assign`, { collectorUserId: w.sL.collector.id });
    await api(w.sL.collector).post(`/v1/lab/bookings/${b.id}/status`, { to: 'collector_on_way' });
    const r = await api(w.sL.collector).post(`/v1/lab/bookings/${b.id}/status`, { to: 'collector_arrived' });
    expect(r.body.booking).toMatchObject({ status: 'collector_arrived', statusLabel: 'Collector arrived' });
    const n = await prisma.notification.findFirstOrThrow({ where: { kind: 'collector_arrived' } });
    expect(n.body).toContain('at your door');
    expect(await prisma.outbox.count({ where: { template: 'uh_collector_arrived' } })).toBe(1);
    expect((await api(w.c1.u).get('/v1/bookings', { query: { status: 'upcoming' } })).body.items[0].status).toBe('collector_arrived');
    expect((await api(w.c1.u).post(`/v1/lab/bookings/${b.id}/status`, { to: 'sample_collected' })).statusCode).toBe(403);
    expect((await api(w.sL.collector).post(`/v1/lab/bookings/${b.id}/status`, { to: 'sample_collected' })).body.booking.status).toBe('sample_collected');
    // optional: on_way → sample_collected still works
    const c = await labBooking(w, { time: '08:30' });
    await api(w.sL.lab).post(`/v1/lab/bookings/${c.id}/assign`, { collectorUserId: w.sL.collector.id });
    await api(w.sL.collector).post(`/v1/lab/bookings/${c.id}/status`, { to: 'collector_on_way' });
    expect((await api(w.sL.collector).post(`/v1/lab/bookings/${c.id}/status`, { to: 'sample_collected' })).statusCode).toBe(200);
    // no-show at the door after arriving
    const d = await labBooking(w, { time: '09:00' });
    await api(w.sL.lab).post(`/v1/lab/bookings/${d.id}/assign`, { collectorUserId: w.sL.collector.id });
    await api(w.sL.collector).post(`/v1/lab/bookings/${d.id}/status`, { to: 'collector_on_way' });
    await api(w.sL.collector).post(`/v1/lab/bookings/${d.id}/status`, { to: 'collector_arrived' });
    expect((await api(w.sL.collector).post(`/v1/lab/bookings/${d.id}/status`, { to: 'no_show' })).body.booking.status).toBe('no_show');
    const v = await labBooking(w, { mode: 'lab_visit', time: '10:00' });
    expect((await api(w.sL.lab).post(`/v1/lab/bookings/${v.id}/status`, { to: 'collector_arrived' })).statusCode).toBe(409);
    expect((await api(w.sL.collector).get('/v1/lab/collector/today')).statusCode).toBe(200);
  });
});
