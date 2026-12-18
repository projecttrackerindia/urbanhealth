import { beforeEach, describe, expect, it } from 'vitest';
import { api, at, day, prisma, resetDb, getApp, makeWorld, type World } from './helpers.js';

let w: World;
beforeEach(async () => { await resetDb(); await getApp(); w = await makeWorld(); });

/** 20 customers race for one slot (CONTRACT §9). */
async function race(body: (i: number, c: { u: any; self: any; addr: any }) => Record<string, unknown>) {
  const customers = await Promise.all(Array.from({ length: 20 }, async (_, i) => {
    const u = await prisma.user.create({ data: { phone: `+9198000${String(i).padStart(5, '0')}`, role: 'customer', name: `Racer ${i}` } });
    const self = await prisma.patient.create({ data: { ownerUserId: u.id, name: `Racer ${i}`, relation: 'self' } });
    const addr = await prisma.address.create({ data: { userId: u.id, label: 'Home', line1: 'x', area: 'Kadavanthra', city: 'Kochi', pincode: '682020' } });
    return { u, self, addr };
  }));
  const res = await Promise.all(customers.map((c, i) => api(c.u).post('/v1/bookings', { patientId: c.self.id, payMode: 'online', ...body(i, c) })));
  return res;
}

describe('slot safety: advisory lock + unique partial index', () => {
  it('perSlot = 1: exactly one of 20 parallel bookings succeeds', async () => {
    const res = await race(() => ({ type: 'doctor', mode: 'clinic', providerId: w.docA.p.id, startsAt: at(day(2), '10:00') }));
    const ok = res.filter((r) => r.statusCode === 201);
    expect(ok).toHaveLength(1);
    expect(res.filter((r) => r.statusCode === 409).every((r) => r.body.error.code === 'slot_full')).toBe(true);
    expect(res.filter((r) => r.statusCode !== 201 && r.statusCode !== 409)).toHaveLength(0);
    expect(await prisma.booking.count({ where: { providerId: w.docA.p.id } })).toBe(1);
  });

  it('perSlot = 3: exactly three succeed', async () => {
    const res = await race(() => ({ type: 'doctor', mode: 'clinic', providerId: w.groupA.p.id, startsAt: at(day(2), '10:00') }));
    expect(res.filter((r) => r.statusCode === 201)).toHaveLength(3);
    expect(res.filter((r) => r.statusCode === 409)).toHaveLength(17);
  });

  it('lab home collection: exactly homePerSlot (2) succeed', async () => {
    const res = await race((_, c) => ({ type: 'lab', mode: 'home', labTestIds: [w.tests[0]!.id], startsAt: at(day(2), '08:00'), addressId: c.addr.id }));
    expect(res.filter((r) => r.statusCode === 201)).toHaveLength(2);
  });

  it('the partial unique index rejects a second live booking even without the lock', async () => {
    const r = await api(w.c1.u).post('/v1/bookings', { type: 'doctor', mode: 'clinic', providerId: w.docA.p.id, patientId: w.c1.self.id, startsAt: at(day(2), '10:00') });
    const b = await prisma.booking.findUniqueOrThrow({ where: { id: r.body.booking.id } });
    const { id: _id, code: _c, createdAt: _ca, updatedAt: _ua, ...rest } = b;
    await expect(prisma.booking.create({ data: { ...rest, code: 'BDUP1' } as any })).rejects.toMatchObject({ code: 'P2002' });
    // Once cancelled, the slot can be reused.
    await prisma.booking.update({ where: { id: b.id }, data: { status: 'cancelled_by_patient' } });
    await expect(prisma.booking.create({ data: { ...rest, status: 'confirmed', code: 'BDUP2' } as any })).resolves.toBeTruthy();
  });
});
