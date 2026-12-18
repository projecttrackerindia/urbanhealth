import { beforeEach, describe, expect, it } from 'vitest';
import { api, at, day, clock, prisma, resetDb, getApp, makeWorld, doctorBooking, fakeMsg, type World } from './helpers.js';

let w: World;
beforeEach(async () => { await resetDb(); await getApp(); w = await makeWorld(); });
const lookup = (u: any, phone: string) => api(u).get('/v1/desk/patients', { query: { phone } });

describe('desk walk-in lookup is private (consent by OTP)', () => {
  it('a hospital the customer never used sees only that the account exists, with a masked name', async () => {
    await doctorBooking(w); // Ravi booked at hospital A
    const b = await lookup(w.sB.desk, w.c1.u.phone!);
    expect(b.body).toMatchObject({ exists: true, consent: false, customer: { maskedName: 'R*** K***' }, items: [], hiddenFamilyMembers: 2 });
    expect(b.body.customer.name).toBeUndefined();
    expect(b.body.customer.id).toBeUndefined();
    expect(JSON.stringify(b.body)).not.toContain('Mother');
  });

  it('a hospital sees full details only for family members who booked there', async () => {
    const bk = await doctorBooking(w);
    await prisma.booking.update({ where: { id: bk.id }, data: { status: 'completed' } });
    const a = await lookup(w.sA.desk, w.c1.u.phone!);
    expect(a.body.consent).toBe(false);
    expect(a.body.customer).toMatchObject({ id: w.c1.u.id, name: 'Ravi Kumar' });
    expect(a.body.items).toEqual([expect.objectContaining({ id: w.c1.self.id, visitsHere: 1 })]);
    expect(a.body.hiddenFamilyMembers).toBe(1);
  });

  it('unknown numbers and staff numbers look the same: no account', async () => {
    expect((await lookup(w.sA.desk, '+919999988888')).body).toMatchObject({ exists: false, customer: null, items: [] });
    expect((await lookup(w.sA.desk, w.sB.admin.phone!)).body.exists).toBe(false);
  });

  it('without consent the desk cannot book an unlisted family member or add one to an existing account', async () => {
    await doctorBooking(w);
    const d = api(w.sB.desk);
    const r1 = await d.post('/v1/desk/bookings', { phone: w.c1.u.phone, name: 'x', patientId: w.c1.mother.id, providerId: w.docB.p.id, startsAt: at(day(1), '09:00') });
    expect(r1.body.error.code).toBe('consent_required');
    const r2 = await d.post('/v1/desk/bookings', { phone: w.c1.u.phone, name: 'New Kid', providerId: w.docB.p.id, startsAt: at(day(1), '09:00') });
    expect(r2.body.error.code).toBe('consent_required');
    expect(await prisma.patient.count({ where: { ownerUserId: w.c1.u.id } })).toBe(2);
  });

  it('consent: WhatsApp code to the customer → this hospital sees and can add to the family; audited; other hospitals still cannot', async () => {
    const d = api(w.sB.desk);
    const c = await d.post('/v1/desk/patients/consent', { phone: w.c1.u.phone });
    expect(c.statusCode).toBe(200);
    expect(fakeMsg().sent.at(-1)).toMatchObject({ channel: 'whatsapp', to: w.c1.u.phone });
    expect((await d.post('/v1/desk/patients/consent/verify', { challengeId: c.body.challengeId, code: '000000' })).body.error.code).toBe('invalid_code');
    const v = await d.post('/v1/desk/patients/consent/verify', { challengeId: c.body.challengeId, code: '123456' });
    expect(v.statusCode).toBe(200);
    expect(v.body).toMatchObject({ consent: true, customer: { id: w.c1.u.id, name: 'Ravi Kumar' } });
    expect(v.body.items).toHaveLength(2);
    expect((await lookup(w.sB.desk, w.c1.u.phone!)).body).toMatchObject({ consent: true, hiddenFamilyMembers: 0 });
    expect(await prisma.auditLog.count({ where: { action: 'patient_access.grant', entityId: w.c1.u.id } })).toBe(1);
    expect(await prisma.hospitalPatientAccess.count({ where: { hospitalId: w.B.h.id, customerUserId: w.c1.u.id } })).toBe(1);
    // Now B can book the mother and add a new family member.
    expect((await d.post('/v1/desk/bookings', { phone: w.c1.u.phone, name: 'x', patientId: w.c1.mother.id, providerId: w.docB.p.id, startsAt: at(day(1), '09:00') })).statusCode).toBe(201);
    expect((await d.post('/v1/desk/bookings', { phone: w.c1.u.phone, name: 'New Kid', providerId: w.docB.p.id, startsAt: at(day(1), '09:15') })).statusCode).toBe(201);
    // Hospital A got nothing from B's consent.
    expect((await lookup(w.sA.desk, w.c1.u.phone!)).body).toMatchObject({ consent: false, items: [] });
  });

  it('a consent code is bound to its hospital and can never sign anyone in', async () => {
    const c = await api(w.sB.desk).post('/v1/desk/patients/consent', { phone: w.c1.u.phone });
    expect((await api(w.sA.desk).post('/v1/desk/patients/consent/verify', { challengeId: c.body.challengeId, code: '123456' })).body.error.code).toBe('invalid_challenge');
    const signIn = await api(null).post('/v1/auth/otp/verify', { challengeId: c.body.challengeId, code: '123456' });
    expect(signIn.statusCode).toBe(400);
    expect(signIn.body.error.code).toBe('invalid_challenge');
    expect(signIn.body.access).toBeUndefined();
    // and a sign-in code cannot grant consent
    clock.set(new Date(Date.now() + 31_000));
    const s = await api(null).post('/v1/auth/otp/send', { target: w.c1.u.phone, channel: 'whatsapp' });
    expect((await api(w.sB.desk).post('/v1/desk/patients/consent/verify', { challengeId: s.body.challengeId, code: '123456' })).body.error.code).toBe('invalid_challenge');
  });

  it('email consent goes only to the email on file, never one the desk types', async () => {
    expect((await api(w.sB.desk).post('/v1/desk/patients/consent', { phone: w.c1.u.phone, channel: 'email', email: 'desk@evil.example' })).body.error.code).toBe('email_required');
    await prisma.user.update({ where: { id: w.c1.u.id }, data: { email: 'ravi@example.com' } });
    expect((await api(w.sB.desk).post('/v1/desk/patients/consent', { phone: w.c1.u.phone, channel: 'email' })).statusCode).toBe(200);
    expect(fakeMsg().sent.at(-1)).toMatchObject({ channel: 'email', to: 'ravi@example.com' });
    expect(fakeMsg().sent.at(-1)!.text).toContain('cannot be used to sign in');
  });

  it('only desk roles; unknown customers 404', async () => {
    expect((await api(w.docA.u).post('/v1/desk/patients/consent', { phone: w.c1.u.phone })).statusCode).toBe(403);
    expect((await api(w.c2.u).get('/v1/desk/patients', { query: { phone: w.c1.u.phone! } })).statusCode).toBe(403);
    expect((await api(w.sA.desk).post('/v1/desk/patients/consent', { phone: '+919999977777' })).statusCode).toBe(404);
  });
});

describe('settings take effect', () => {
  it('refund windows from /admin/settings change the cancel preview and the actual refund', async () => {
    const b = await doctorBooking(w);
    clock.set(new Date(b.startsAt.getTime() - 10 * 3_600_000)); // 10 h before
    const preview = () => api(w.c1.u).post(`/v1/bookings/${b.id}/cancel`, {}, { query: { preview: 1 } });
    expect((await preview()).body.preview).toMatchObject({ percent: 100, refundPaise: 50000 });
    expect((await api(w.uh.super).put('/v1/admin/settings', { values: { full_refund_hours: 24 }, reason: 'stricter' })).statusCode).toBe(200);
    expect((await preview()).body.preview).toMatchObject({ percent: 50, refundPaise: 25000 });
    await api(w.uh.super).put('/v1/admin/settings', { values: { half_refund_hours: 12 }, reason: 'stricter still' });
    expect((await preview()).body.preview).toMatchObject({ percent: 0, refundPaise: 0 });
    await api(w.uh.super).put('/v1/admin/settings', { values: { half_refund_hours: 8 }, reason: 'back off' });
    const r = await api(w.c1.u).post(`/v1/bookings/${b.id}/cancel`, {});
    expect(r.body.refundPaise).toBe(25000);
  });

  it('platform fee, support cap and bot cap from settings apply', async () => {
    await api(w.uh.super).put('/v1/admin/settings', { values: { platform_fee_paise: 2500, support_refund_cap_paise: 1000, bot_refund_cap_paise: 10000 }, reason: 'test' });
    const q = await api(w.c1.u).post('/v1/bookings/quote', { type: 'doctor', mode: 'clinic', providerId: w.docA.p.id, patientId: w.c1.self.id, startsAt: at(day(2), '10:00') });
    expect(q.body).toMatchObject({ platformFeePaise: 2500, totalPaise: 52500 });
    const b = await doctorBooking(w);
    expect(b.totalPaise).toBe(52500);
    expect((await api(w.uh.support).post('/v1/admin/refunds', { bookingId: b.id, amountPaise: 1001, reason: 'too much' })).body.error.code).toBe('refund_cap_exceeded');
    expect((await api(w.uh.support).post('/v1/admin/refunds', { bookingId: b.id, amountPaise: 1000, reason: 'goodwill' })).statusCode).toBe(201);
    const v = await doctorBooking(w, { mode: 'video' }); // ₹400 refund > ₹100 bot cap → human
    const t = await api(w.c1.u).post('/v1/support/threads', { message: `yes cancel ${v.code}` });
    expect(t.body.status).toBe('waiting_human');
  });

  it('settings are cached for at most 60 seconds', async () => {
    const { getSetting } = await import('../src/services/settings.js');
    expect(await getSetting('platform_fee_paise')).toBe(1900);
    await prisma.setting.create({ data: { key: 'platform_fee_paise', value: 3000 } }); // bypasses the admin route
    expect(await getSetting('platform_fee_paise')).toBe(1900);
    const real = Date.now;
    Date.now = () => real() + 61_000;
    try { expect(await getSetting('platform_fee_paise')).toBe(3000); } finally { Date.now = real; }
  });
});

describe('customers see and revoke hospital access', () => {
  it('list, revoke (audited), and the desk falls back to masked + consent_required', async () => {
    const d = api(w.sB.desk);
    const c = await d.post('/v1/desk/patients/consent', { phone: w.c1.u.phone });
    await d.post('/v1/desk/patients/consent/verify', { challengeId: c.body.challengeId, code: '123456' });
    const list = await api(w.c1.u).get('/v1/me/hospital-access');
    expect(list.body.items).toEqual([expect.objectContaining({ hospital: expect.objectContaining({ id: w.B.h.id, name: 'Beta Clinic' }), grantedAt: expect.any(String), expiresAt: expect.any(String) })]);
    expect(list.body.nextCursor).toBeNull();
    expect((await api(w.c2.u).get('/v1/me/hospital-access')).body.items).toHaveLength(0);
    expect((await api(w.c2.u).del(`/v1/me/hospital-access/${list.body.items[0].id}`)).statusCode).toBe(404);
    expect((await api(w.sB.desk).get('/v1/me/hospital-access')).statusCode).toBe(403);
    expect((await api(w.c1.u).del(`/v1/me/hospital-access/${list.body.items[0].id}`)).statusCode).toBe(200);
    expect(await prisma.auditLog.count({ where: { action: 'patient_access.revoke', actorUserId: w.c1.u.id } })).toBe(1);
    expect((await api(w.c1.u).get('/v1/me/hospital-access')).body.items).toHaveLength(0);
    expect((await lookup(w.sB.desk, w.c1.u.phone!)).body).toMatchObject({ consent: false, items: [], customer: { maskedName: 'R*** K***' } });
    const r = await d.post('/v1/desk/bookings', { phone: w.c1.u.phone, name: 'x', patientId: w.c1.mother.id, providerId: w.docB.p.id, startsAt: at(day(1), '09:30') });
    expect(r.statusCode).toBe(403);
    expect(r.body.error.code).toBe('consent_required');
  });
});
