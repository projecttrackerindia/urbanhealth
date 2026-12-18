import { beforeEach, describe, expect, it } from 'vitest';
import { api, prisma, resetDb, getApp, makeWorld, doctorBooking, type World } from './helpers.js';

let w: World;
beforeEach(async () => { await resetDb(); await getApp(); w = await makeWorld(); });

describe('family members', () => {
  it('CRUD own patients; cannot touch another customer\'s; self cannot be removed or duplicated', async () => {
    const c = api(w.c1.u);
    expect((await c.get('/v1/patients')).body.items).toHaveLength(2);
    const p = await c.post('/v1/patients', { name: 'Ananya', relation: 'child', gender: 'female', dob: '2017-01-20' });
    expect(p.statusCode).toBe(201);
    expect((await c.patch(`/v1/patients/${p.body.id}`, { bloodGroup: 'O+' })).body.bloodGroup).toBe('O+');
    expect((await api(w.c2.u).patch(`/v1/patients/${p.body.id}`, { name: 'x' })).statusCode).toBe(404);
    expect((await api(w.c2.u).del(`/v1/patients/${p.body.id}`)).statusCode).toBe(404);
    expect((await c.del(`/v1/patients/${w.c1.self.id}`)).body.error.code).toBe('self_profile');
    expect((await c.post('/v1/patients', { name: 'me again', relation: 'self' })).body.error.code).toBe('self_exists');
    expect((await c.del(`/v1/patients/${p.body.id}`)).statusCode).toBe(200);
    expect((await c.get('/v1/patients')).body.items).toHaveLength(2);
    // Deleted patients cannot be booked for.
    expect((await c.post('/v1/bookings/quote', { type: 'doctor', mode: 'clinic', providerId: w.docA.p.id, patientId: p.body.id, startsAt: new Date().toISOString() })).statusCode).toBe(404);
    expect((await api(w.sA.desk).get('/v1/patients')).statusCode).toBe(403);
  });

  it('book for a family member', async () => {
    const b = await doctorBooking(w, { patientId: w.c1.mother.id });
    expect(b.patientId).toBe(w.c1.mother.id);
  });
});

describe('addresses', () => {
  it('CRUD and ownership; validation', async () => {
    const c = api(w.c1.u);
    const a = await c.post('/v1/addresses', { label: 'Office', line1: 'Infopark', area: 'Kakkanad', city: 'Kochi', pincode: '682030', lat: 10.01, lng: 76.34 });
    expect(a.statusCode).toBe(201);
    expect((await c.get('/v1/addresses')).body.items).toHaveLength(2);
    expect((await c.patch(`/v1/addresses/${a.body.id}`, { label: 'Work' })).body.label).toBe('Work');
    expect((await api(w.c2.u).del(`/v1/addresses/${a.body.id}`)).statusCode).toBe(404);
    expect((await c.post('/v1/addresses', { label: 'x', line1: 'x', area: 'x', city: 'x', pincode: '12' })).body.error).toMatchObject({ code: 'validation_error', field: 'pincode' });
    expect((await c.del(`/v1/addresses/${a.body.id}`)).statusCode).toBe(200);
  });
});

describe('home, devices, diet', () => {
  it('home has the upcoming booking, quick actions, specialties, diet card', async () => {
    const b = await doctorBooking(w);
    const h = await api(w.c1.u).get('/v1/home');
    expect(h.body.upcoming.id).toBe(b.id);
    expect(h.body.quickActions.map((q: any) => q.key)).toEqual(['book_doctor', 'video_consult', 'lab_test', 'dietitian']);
    expect(h.body.specialties).toHaveLength(3);
    expect(h.body.dietCard.hasPreferences).toBe(false);
    expect(h.body.unreadNotifications).toBe(1);
    expect((await api(w.sA.admin).get('/v1/home')).statusCode).toBe(403);
  });

  it('device tokens register (and move between users) and unregister', async () => {
    expect((await api(w.c1.u).post('/v1/devices', { expoToken: 'ExponentPushToken[xyz0001]', platform: 'ios' })).statusCode).toBe(200);
    await api(w.c2.u).post('/v1/devices', { expoToken: 'ExponentPushToken[xyz0001]' });
    expect((await prisma.deviceToken.findUniqueOrThrow({ where: { expoToken: 'ExponentPushToken[xyz0001]' } })).userId).toBe(w.c2.u.id);
    expect((await api(w.c2.u).del('/v1/devices/ExponentPushToken[xyz0001]')).statusCode).toBe(200);
    expect(await prisma.deviceToken.count()).toBe(0);
  });

  it('diet preferences get/put; plan empty until a dietitian writes one', async () => {
    const c = api(w.c1.u);
    expect((await c.get('/v1/diet/preferences')).body.preferences).toBeNull();
    expect((await c.put('/v1/diet/preferences', { goal: 'Lower sugar', type: 'veg', region: 'Kerala', allergies: ['peanuts'] })).body.preferences).toMatchObject({ goal: 'Lower sugar', mealsPerDay: 3 });
    expect((await c.put('/v1/diet/preferences', { goal: 'x', type: 'pescatarian', region: 'x' })).statusCode).toBe(400);
    expect((await c.get('/v1/diet/plan')).body.plan).toBeNull();
  });
});

describe('reports', () => {
  it('lists prescriptions, lab reports and diet plans for own patients; filter by patient', async () => {
    const b = await doctorBooking(w);
    await prisma.booking.update({ where: { id: b.id }, data: { status: 'completed' } });
    await prisma.prescription.create({ data: { bookingId: b.id, providerId: w.docA.p.id, patientId: w.c1.self.id, diagnosis: 'Flu', medicines: [] } });
    const r = await api(w.c1.u).get('/v1/reports');
    expect(r.body.items).toHaveLength(1);
    expect(r.body.items[0]).toMatchObject({ kind: 'prescription', title: 'Flu', hasFile: false });
    expect((await api(w.c1.u).get('/v1/reports', { query: { patientId: w.c1.mother.id } })).body.items).toHaveLength(0);
    expect((await api(w.c1.u).get('/v1/reports', { query: { patientId: w.c2.self.id } })).statusCode).toBe(404);
    expect((await api(w.c1.u).get(`/v1/reports/${r.body.items[0].id}/file`)).statusCode).toBe(404); // no file
    expect((await api(w.c2.u).get(`/v1/reports/${r.body.items[0].id}/file`)).statusCode).toBe(404);
  });
});
