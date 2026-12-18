import { beforeEach, describe, expect, it } from 'vitest';
import { api, at, day, clock, prisma, resetDb, getApp, makeWorld, doctorBooking, type World } from './helpers.js';
import { refreshProviderSearch } from '../src/services/search.js';

let w: World;
beforeEach(async () => { await resetDb(); await getApp(); w = await makeWorld(); });
const s = (query: Record<string, string | number | boolean | undefined>) => api(null).get('/v1/search', { query });
const ids = (r: any) => r.body.items.map((x: any) => x.id);

describe('search (§4)', () => {
  it('text: name, specialty, hospital name and area, with typos (trigram)', async () => {
    expect(ids(await s({ q: 'anjali', type: 'doctor' }))).toEqual([w.docA.p.id]);
    expect(ids(await s({ q: 'cardio', type: 'doctor' }))[0]).toBe(w.docA2.p.id);
    expect(ids(await s({ q: 'beta clinic', type: 'doctor' }))).toEqual([w.docB.p.id]);
    expect(ids(await s({ q: 'jayanagar', type: 'doctor' }))).toEqual([w.docB.p.id]);
    expect(ids(await s({ q: 'anjli menon', type: 'doctor' }))[0]).toBe(w.docA.p.id);
    expect((await s({ q: 'zzzzqqq' })).body.items).toHaveLength(0);
  });

  it('labs: by test name or included parameter', async () => {
    expect(ids(await s({ q: 'lipid', type: 'lab' }))[0]).toBe(w.tests[1]!.id);
    expect(ids(await s({ q: 'triglycerides', type: 'lab' }))[0]).toBe(w.tests[1]!.id);
    const all = await s({ q: 'blood count' });
    expect(all.body.items[0]).toMatchObject({ kind: 'lab_test', id: w.tests[0]!.id, feePaise: 35000 });
  });

  it('diet type returns dietitians only', async () => {
    expect(ids(await s({ type: 'diet' }))).toEqual([w.dietA.p.id]);
  });

  it('ranking: equal text rank → nearer first; then sooner slot; then rating', async () => {
    // Both general physicians; user in Bengaluru → docB (Jayanagar) before docA/groupA (Kochi).
    const blr = await s({ type: 'doctor', specialty: 'general-physician', lat: 12.93, lng: 77.6 });
    expect(ids(blr)[0]).toBe(w.docB.p.id);
    expect(blr.body.items[0].distanceKm).toBeLessThan(10);
    const kochi = await s({ type: 'doctor', specialty: 'general-physician', lat: 9.97, lng: 76.3 });
    expect(ids(kochi).at(-1)).toBe(w.docB.p.id);
    // docA and groupA are equidistant: fill docA's next slots so groupA's slot is sooner.
    clock.set(new Date(at(day(0), '05:00')));
    await prisma.leave.create({ data: { providerId: w.docA.p.id, from: new Date(at(day(0), '00:00')), to: new Date(at(day(1), '00:00')) } });
    const k2 = await s({ type: 'doctor', specialty: 'general-physician', lat: 9.97, lng: 76.3 });
    expect(ids(k2).slice(0, 2)).toEqual([w.groupA.p.id, w.docA.p.id]);
    // Same distance, same next slot → rating decides.
    await prisma.leave.deleteMany();
    await prisma.provider.update({ where: { id: w.docA.p.id }, data: { ratingAvg: 4.9, ratingCount: 10 } });
    await prisma.provider.update({ where: { id: w.groupA.p.id }, data: { ratingAvg: 3.9, ratingCount: 10 } });
    const k3 = await s({ type: 'doctor', specialty: 'general-physician', lat: 9.97, lng: 76.3 });
    expect(ids(k3).slice(0, 2)).toEqual([w.docA.p.id, w.groupA.p.id]);
  });

  it('filters: specialty, mode, gender, language, feeMax, city, availableToday; sort by fee', async () => {
    expect(ids(await s({ type: 'doctor', specialty: 'cardiology' }))).toEqual([w.docA2.p.id]);
    expect(ids(await s({ type: 'doctor', gender: 'male' })).sort()).toEqual([w.docA2.p.id, w.docB.p.id].sort());
    expect(ids(await s({ type: 'doctor', language: 'kn' }))).toEqual([w.docB.p.id]);
    expect(ids(await s({ type: 'doctor', feeMax: 55000, mode: 'clinic' })).sort()).toEqual([w.docA.p.id, w.groupA.p.id].sort());
    expect(ids(await s({ type: 'doctor', city: 'bengaluru' }))).toEqual([w.docB.p.id]);
    await prisma.schedule.deleteMany({ where: { providerId: w.docA2.p.id, mode: 'video' } });
    expect(ids(await s({ type: 'doctor', mode: 'video' }))).not.toContain(w.docA2.p.id);
    clock.set(new Date(at(day(0), '13:30')));
    await prisma.schedule.deleteMany({ where: { providerId: w.docB.p.id, mode: 'video' } });
    expect(ids(await s({ type: 'doctor', availableToday: true }))).not.toContain(w.docB.p.id);
    const byFee = await s({ type: 'doctor', sort: 'fee', mode: 'clinic' });
    expect(byFee.body.items.map((x: any) => x.feePaise)).toEqual([...byFee.body.items.map((x: any) => x.feePaise)].sort((a: number, b: number) => a - b));
  });

  it('next slot and paging; paused or inactive providers are hidden', async () => {
    const r = await s({ type: 'doctor', limit: 2 });
    expect(r.body.items).toHaveLength(2);
    expect(r.body.items[0].nextSlotAt).toBeTruthy();
    expect(r.body.total).toBe(4);
    const r2 = await s({ type: 'doctor', limit: 2, cursor: r.body.nextCursor });
    expect(r2.body.items).toHaveLength(2);
    expect(r2.body.nextCursor).toBeNull();
    await prisma.provider.update({ where: { id: w.docA.p.id }, data: { status: 'inactive' } });
    await prisma.hospital.update({ where: { id: w.B.h.id }, data: { status: 'paused' } });
    expect(ids(await s({ type: 'doctor' }))).toEqual(expect.not.arrayContaining([w.docA.p.id, w.docB.p.id]));
  });

  it('search text refreshes when a provider changes', async () => {
    await prisma.provider.update({ where: { id: w.docB.p.id }, data: { name: 'Dr. Kavya Reddy' } });
    await refreshProviderSearch(w.docB.p.id);
    expect(ids(await s({ q: 'kavya' }))).toEqual([w.docB.p.id]);
  });
});

describe('discovery and slots', () => {
  it('specialties and provider profile with reviews and modes', async () => {
    expect((await api(null).get('/v1/specialties')).body.items).toHaveLength(3);
    const b = await doctorBooking(w);
    await prisma.booking.update({ where: { id: b.id }, data: { status: 'completed' } });
    await api(w.c1.u).post(`/v1/bookings/${b.id}/review`, { rating: 5, text: 'Great' });
    const p = await api(null).get(`/v1/providers/${w.docA.p.id}`);
    expect(p.body).toMatchObject({ name: 'Dr. Anjali Menon', rating: 5, ratingCount: 1, modes: expect.arrayContaining(['clinic', 'video']) });
    expect(p.body.reviews[0]).toMatchObject({ rating: 5, by: 'Ravi' });
    expect((await api(null).get('/v1/providers/nope')).statusCode).toBe(404);
  });

  it('provider slots: 16 clinic + 8 video per day; booked ones unavailable; past ones unavailable', async () => {
    const r = await api(null).get(`/v1/providers/${w.docA.p.id}/slots`, { query: { date: day(2) } });
    expect(r.body.slots).toHaveLength(24);
    await doctorBooking(w);
    const r2 = await api(null).get(`/v1/providers/${w.docA.p.id}/slots`, { query: { date: day(2), mode: 'clinic' } });
    expect(r2.body.slots).toHaveLength(16);
    expect(r2.body.slots.find((x: any) => x.startsAt === at(day(2), '10:00'))).toMatchObject({ available: false, booked: 1, capacity: 1 });
    clock.set(new Date(at(day(0), '11:00')));
    const today = await api(null).get(`/v1/providers/${w.docA.p.id}/slots`, { query: { date: day(0), mode: 'clinic' } });
    expect(today.body.slots.filter((x: any) => x.available)).toHaveLength(7);
    expect((await api(null).get(`/v1/providers/${w.docA.p.id}/slots`, { query: { date: '18-12-2026' } })).statusCode).toBe(400);
  });

  it('lab tests list/detail and slots (home vs lab visit, pincode served)', async () => {
    const list = await api(null).get('/v1/labs/tests');
    expect(list.body.items).toHaveLength(3);
    expect((await api(null).get('/v1/labs/tests', { query: { q: 'lipid' } })).body.items[0].id).toBe(w.tests[1]!.id);
    expect((await api(null).get(`/v1/labs/tests/${w.tests[0]!.id}`)).body.hospital.name).toBe('Lambda Labs');
    const home = await api(null).get(`/v1/labs/tests/${w.tests[0]!.id}/slots`, { query: { date: day(2), mode: 'home', pincode: '682020' } });
    expect(home.body).toMatchObject({ served: true });
    expect(home.body.slots[0]).toMatchObject({ capacity: 2, mode: 'home' });
    expect((await api(null).get(`/v1/labs/tests/${w.tests[0]!.id}/slots`, { query: { date: day(2), mode: 'home', pincode: '560001' } })).body).toMatchObject({ served: false, slots: [] });
    expect((await api(null).get(`/v1/labs/tests/${w.tests[2]!.id}/slots`, { query: { date: day(2), mode: 'home' } })).body.served).toBe(false);
    expect((await api(null).get(`/v1/labs/tests/${w.tests[0]!.id}/slots`, { query: { date: day(2), mode: 'lab_visit' } })).body.slots[0].capacity).toBe(3);
  });
});
