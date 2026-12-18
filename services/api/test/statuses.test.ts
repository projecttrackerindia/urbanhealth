/** Status lists are derived from the shared state machine; a new status (collector_arrived) must show up everywhere. */
import { beforeEach, describe, expect, it } from 'vitest';
import { BOOKING_STATUSES, TERMINAL } from '@uh/shared';
import { api, at, day, clock, prisma, resetDb, getApp, makeWorld, doctorBooking, labBooking, type World } from './helpers.js';
import { ACTIVE, HOLDS_SLOT, FREES_SLOT, BEFORE_VISIT, COLLECTOR_VISIBLE, OFF_BOARD } from '../src/lib/statuses.js';
import { reminders, noShowSweep } from '../src/jobs/index.js';

let w: World;
beforeEach(async () => { await resetDb(); await getApp(); w = await makeWorld(); });

async function arrived(o: { date?: string; time?: string } = {}) {
  const b = await labBooking(w, o);
  await api(w.sL.lab).post(`/v1/lab/bookings/${b.id}/assign`, { collectorUserId: w.sL.collector.id });
  await api(w.sL.collector).post(`/v1/lab/bookings/${b.id}/status`, { to: 'collector_on_way' });
  await api(w.sL.collector).post(`/v1/lab/bookings/${b.id}/status`, { to: 'collector_arrived' });
  return b;
}

describe('derived status groups', () => {
  it('every status is either active or terminal; slot holders match the DB partial index', async () => {
    for (const s of BOOKING_STATUSES) expect(ACTIVE.includes(s) !== TERMINAL.includes(s), s).toBe(true);
    expect(ACTIVE).toContain('collector_arrived');
    expect(HOLDS_SLOT).toContain('collector_arrived');
    expect(BEFORE_VISIT).toContain('collector_arrived');
    expect(COLLECTOR_VISIBLE).toEqual(['collector_assigned', 'collector_on_way', 'collector_arrived', 'sample_collected']);
    expect(OFF_BOARD).not.toContain('collector_arrived');
    const [idx] = await prisma.$queryRaw<{ def: string }[]>`SELECT pg_get_indexdef(indexrelid) AS def FROM pg_index WHERE indexrelid = '"Booking_exclusive_slot_uq"'::regclass`;
    for (const s of FREES_SLOT) expect(idx!.def).toContain(`'${s}'`);
    for (const s of HOLDS_SLOT) expect(idx!.def).not.toContain(`'${s}'`);
  });
});

describe('collector_arrived (and other mid-flow statuses) stay visible everywhere', () => {
  it('/home keeps the upcoming card, even after the slot end time while under way', async () => {
    const b = await arrived();
    expect((await api(w.c1.u).get('/v1/home')).body.upcoming).toMatchObject({ id: b.id, status: 'collector_arrived' });
    clock.set(new Date(b.endsAt.getTime() + 20 * 60_000));
    expect((await api(w.c1.u).get('/v1/home')).body.upcoming).toMatchObject({ id: b.id, status: 'collector_arrived' });
    await api(w.sL.collector).post(`/v1/lab/bookings/${b.id}/status`, { to: 'sample_collected' });
    await api(w.sL.lab).post(`/v1/lab/bookings/${b.id}/status`, { to: 'processing' });
    clock.set(new Date(b.endsAt.getTime() + 20 * 3_600_000));
    expect((await api(w.c1.u).get('/v1/home')).body.upcoming).toMatchObject({ id: b.id, status: 'processing' });
    expect((await api(w.c1.u).get('/v1/bookings', { query: { status: 'upcoming' } })).body.items.map((x: any) => x.id)).toEqual([b.id]);
    expect((await api(w.c1.u).get('/v1/bookings', { query: { status: 'past' } })).body.items).toHaveLength(0);
  });

  it('a confirmed booking long past its slot is not "upcoming" any more', async () => {
    const b = await doctorBooking(w);
    clock.set(new Date(b.endsAt.getTime() + 7 * 3_600_000));
    expect((await api(w.c1.u).get('/v1/home')).body.upcoming).toBeNull();
    expect((await api(w.c1.u).get('/v1/bookings', { query: { status: 'past' } })).body.items.map((x: any) => x.id)).toEqual([b.id]);
  });

  it('collector today, lab board, admin bookings and admin live include it', async () => {
    clock.set(new Date(at(day(0), '05:00')));
    const b = await arrived({ date: day(0), time: '08:00' });
    expect((await api(w.sL.collector).get('/v1/lab/collector/today')).body.items.map((x: any) => x.status)).toEqual(['collector_arrived']);
    expect((await api(w.sL.lab).get('/v1/lab/bookings', { query: { date: day(0) } })).body.items.map((x: any) => x.id)).toEqual([b.id]);
    expect((await api(w.uh.ops).get('/v1/admin/bookings', { query: { status: 'collector_arrived' } })).body.items).toHaveLength(1);
    expect((await api(w.uh.ops).get('/v1/admin/live')).body.counts.collector_arrived).toBe(1);
  });

  it('the slot stays taken while the collector is at the door', async () => {
    const b = await arrived();
    const slots = (await api(null).get(`/v1/labs/tests/${w.tests[0]!.id}/slots`, { query: { date: day(2), mode: 'home' } })).body.slots;
    expect(slots.find((s: any) => s.startsAt === b.startsAt.toISOString()).booked).toBe(1);
  });

  it('desk queue and doctor queue show in-progress statuses', async () => {
    const b = await doctorBooking(w);
    await api(w.sA.desk).post(`/v1/desk/bookings/${b.id}/check-in`, {});
    await api(w.docA.u).post(`/v1/doctor/bookings/${b.id}/start`);
    expect((await api(w.sA.desk).get('/v1/desk/queue', { query: { date: day(2) } })).body.items[0].status).toBe('with_doctor');
    expect((await api(w.docA.u).get('/v1/doctor/queue', { query: { date: day(2) } })).body.items[0].status).toBe('with_doctor');
  });

  it('search next-slot skips slots held by in-progress bookings', async () => {
    const first = (await api(null).get('/v1/search', { query: { q: 'anjali', type: 'doctor', mode: 'clinic' } })).body.items[0].nextSlotAt;
    const ist = new Date(new Date(first).getTime() + 330 * 60_000).toISOString();
    const b = await doctorBooking(w, { date: ist.slice(0, 10), time: ist.slice(11, 16) });
    await api(w.sA.desk).post(`/v1/desk/bookings/${b.id}/check-in`, {});
    expect((await api(null).get('/v1/search', { query: { q: 'anjali', type: 'doctor', mode: 'clinic' } })).body.items[0].nextSlotAt).not.toBe(first);
  });
});

describe('jobs follow the state machine', () => {
  it('reminders reach a booking whose collector is on the way / at the door', async () => {
    const b = await arrived();
    const t = b.startsAt.getTime();
    expect((await reminders(new Date(t - 23 * 3_600_000))).sent).toBe(1);
    expect((await reminders(new Date(t - 50 * 60_000))).sent).toBe(1);
  });

  it('no reminders once the visit is under way', async () => {
    const b = await doctorBooking(w);
    await api(w.sA.desk).post(`/v1/desk/bookings/${b.id}/check-in`, {});
    expect((await reminders(new Date(b.startsAt.getTime() - 50 * 60_000))).sent).toBe(0);
  });

  it('no-show sweep: only where the system may; never a collector at the door or a waiting video patient', async () => {
    const lab = await arrived();
    const visit = await labBooking(w, { mode: 'lab_visit', time: '10:00' });
    const video = await doctorBooking(w, { mode: 'video' });
    clock.set(new Date(video.startsAt.getTime() - 60_000));
    await api(w.c1.u).get(`/v1/bookings/${video.id}/video-token`);
    clock.set(new Date(video.endsAt.getTime() + 2 * 3_600_000));
    await noShowSweep(clock.now());
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: visit.id } })).status).toBe('no_show');
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: lab.id } })).status).toBe('collector_arrived');
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: video.id } })).status).toBe('waiting_room');
  });
});

describe('support bot cancel rules follow the state machine', () => {
  it('can cancel when the customer may (collector assigned), not once the collector has arrived', async () => {
    const a = await labBooking(w);
    await api(w.sL.lab).post(`/v1/lab/bookings/${a.id}/assign`, { collectorUserId: w.sL.collector.id });
    const t1 = await api(w.c1.u).post('/v1/support/threads', { message: `please cancel ${a.code}` });
    expect(t1.body.messages.at(-1).body).toContain('If you cancel now');
    const b = await arrived({ time: '08:30' });
    const t2 = await api(w.c1.u).post('/v1/support/threads', { message: `please cancel ${b.code}` });
    expect(t2.body.messages.at(-1).body).toContain('Collector arrived');
  });
});

describe('admin partner list: payout account columns', () => {
  it('bankLinked and bankLast4 are on every row and in the OpenAPI schema', async () => {
    await prisma.hospital.update({ where: { id: w.A.h.id }, data: { bankName: 'HDFC Bank', bankLast4: '4321' } });
    const rows = (await api(w.uh.ops).get('/v1/admin/partners')).body.items;
    expect(rows.find((r: any) => r.id === w.A.h.id)).toMatchObject({ bankLinked: true, bankLast4: '4321', bankName: 'HDFC Bank' });
    const spec = (await (await getApp()).inject({ method: 'GET', url: '/docs/json' })).json();
    const item = spec.paths['/v1/admin/partners'].get.responses['200'].content['application/json'].schema.properties.items.items;
    expect(Object.keys(item.properties)).toEqual(expect.arrayContaining(['bankLinked', 'bankLast4', 'bankName']));
  });
});
