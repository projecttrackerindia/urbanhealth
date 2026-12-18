import { beforeAll, describe, expect, test } from 'vitest';
import { call, items, newCustomer, pick, type Actor } from './lib/http';
import { as, bookAndPay, denied, fx, getBooking, HOUR, ok, selfPatient, uploadReport } from './lib/flows';

let tests: any[];
let homeTest: any;
let address: string;
async function labSlot(mode: 'home' | 'lab_visit', minAhead = 6 * HOUR) {
  for (let d = 0; d < 4; d++) {
    const date = new Date(Date.now() + minAhead + d * 24 * HOUR + 5.5 * HOUR).toISOString().slice(0, 10);
    const r = ok(await call('GET', `/labs/tests/${homeTest.id}/slots`, { query: { date, mode, pincode: fx('lab_pincode') } }), 'lab slots');
    const s = items(r).find((x: any) => new Date(pick<string>(x, 'startsAt', 'start')!).getTime() > Date.now() + minAhead && (x.remaining ?? x.available ?? 1) > 0);
    if (s) return pick<string>(s, 'startsAt', 'start')!;
  }
  throw new Error(`no ${mode} lab slot for ${homeTest.name}`);
}
async function addressFor(c: Actor) {
  return ok(await c.post('/addresses', { label: 'Home', line1: '12 MG Road', line2: '', area: 'Ernakulam', city: 'Kochi', pincode: fx('lab_pincode'), lat: 9.9816, lng: 76.2999 }), 'address').id;
}
async function bookLab(mode: 'home' | 'lab_visit') {
  const c = await newCustomer('Lab Customer');
  const addressId = mode === 'home' ? await addressFor(c) : undefined;
  const startsAt = await labSlot(mode);
  const { booking } = await bookAndPay(c, { type: 'lab', mode, labTestIds: tests.slice(0, 2).filter((t) => mode !== 'home' || t.homeCollection).map((t) => t.id).concat(homeTest.id).filter((v, i, a) => a.indexOf(v) === i), startsAt, addressId });
  return { c, booking };
}

beforeAll(async () => {
  tests = items(ok(await call('GET', '/labs/tests'), 'tests'));
  homeTest = tests.find((t) => t.homeCollection) ?? tests[0];
});

describe('5. Lab', () => {
  test('S40 home collection through report_ready; customer downloads signed report', async () => {
    const { c, booking } = await bookLab('home');
    expect(booking.status).toBe('confirmed');
    expect(booking.code).toMatch(/^L\d+/);
    const staff = await as('lab_staff');
    const col = await as('collector1');
    ok(await staff.post(`/lab/bookings/${booking.id}/assign`, { collectorUserId: col.id }), 'assign');
    expect((await getBooking(c, booking.id)).status).toBe('collector_assigned');
    const today = ok(await col.get('/lab/collector/today'));
    void today; // list is for today only; booking may be tomorrow
    ok(await col.post(`/lab/bookings/${booking.id}/status`, { to: 'collector_on_way' }), 'on the way');
    ok(await col.post(`/lab/bookings/${booking.id}/status`, { to: 'sample_collected' }), 'collected');
    ok(await staff.post(`/lab/bookings/${booking.id}/status`, { to: 'processing' }), 'processing');
    ok(await uploadReport(staff, booking.id), 'upload report');
    expect((await getBooking(c, booking.id)).status).toBe('report_ready');
    const reports = items(ok(await c.get('/reports')));
    const rep = reports.find((r: any) => r.kind !== 'prescription' && (r.bookingId === booking.id || r.bookingCode === booking.code));
    expect(rep, 'lab report listed for the customer').toBeTruthy();
    const f = ok(await c.get(`/reports/${rep.id}/file`), 'signed url');
    expect(pick(f, 'url', 'signedUrl')).toMatch(/^https?:/);
    const notes = JSON.stringify(ok(await c.get('/notifications')));
    expect(notes).toMatch(/report/i);
  });

  test('S41 lab visit: confirmed → checked_in → sample_collected → processing → report_ready', async () => {
    const { c, booking } = await bookLab('lab_visit');
    const staff = await as('lab_staff');
    for (const to of ['checked_in', 'sample_collected', 'processing']) ok(await staff.post(`/lab/bookings/${booking.id}/status`, { to }), to);
    ok(await uploadReport(staff, booking.id, { inRange: 4, flagged: 0 }));
    expect((await getBooking(c, booking.id)).status).toBe('report_ready');
  });

  test('S42 sample rejected → free re-collection booking', async () => {
    const { c, booking } = await bookLab('lab_visit');
    const staff = await as('lab_staff');
    for (const to of ['checked_in', 'sample_collected']) ok(await staff.post(`/lab/bookings/${booking.id}/status`, { to }), to);
    ok(await staff.post(`/lab/bookings/${booking.id}/status`, { to: 'sample_rejected', reason: 'haemolysed' }), 'reject');
    expect((await getBooking(c, booking.id)).status).toBe('sample_rejected');
    const all = items(ok(await c.get('/bookings', { status: 'upcoming' })));
    const re = all.find((b: any) => b.id !== booking.id && (b.followUpOfId === booking.id || b.recollectionOfId === booking.id || b.rescheduledFromId === booking.id || b.type === 'lab'));
    expect(re, 'free re-collection booking created').toBeTruthy();
    expect(re.totalPaise).toBe(0);
  });

  test('S43 collector scope: cannot upload report; second collector cannot move first one\'s booking', async () => {
    const { booking } = await bookLab('home');
    const staff = await as('lab_staff');
    const c1 = await as('collector1');
    const c2 = await as('collector2');
    ok(await staff.post(`/lab/bookings/${booking.id}/assign`, { collectorUserId: c1.id }));
    denied(await c2.post(`/lab/bookings/${booking.id}/status`, { to: 'collector_on_way' }), [403, 404]);
    denied(await uploadReport(c1, booking.id), [403]);
  });

  test('S44 illegal lab moves are refused', async () => {
    const { booking } = await bookLab('lab_visit');
    const staff = await as('lab_staff');
    denied(await staff.post(`/lab/bookings/${booking.id}/status`, { to: 'report_ready' }), [409, 422], /invalid_transition|upload_report/);
    const doc = await as('h1_doctor');
    denied(await doc.post(`/lab/bookings/${booking.id}/status`, { to: 'checked_in' }), [403, 404]);
  });

  test('S16b unserviceable pincode gives no home slots', async () => {
    const date = new Date(Date.now() + 24 * HOUR).toISOString().slice(0, 10);
    const r = await call('GET', `/labs/tests/${homeTest.id}/slots`, { query: { date, mode: 'home', pincode: '110001' } });
    if (r.status < 300) expect(items(r.body).length).toBe(0);
    else expect([400, 422]).toContain(r.status);
  });

  test('S23b customer self patient exists', async () => {
    const c = await newCustomer();
    expect(await selfPatient(c)).toBeTruthy();
  });
});
