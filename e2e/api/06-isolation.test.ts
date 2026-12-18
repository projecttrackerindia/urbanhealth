// §2: "a hospital user can never read another hospital's data. Tests must prove this for each route."
import { beforeAll, describe, expect, test } from 'vitest';
import { call, items, newCustomer, type Actor } from './lib/http';
import { as, book, bookingOf, denied, findSlot, hospital, HOUR, ok, ownProvider, type Ctx } from './lib/flows';

let h1: Ctx; let h2: Ctx;
let h1Provider: { id: string };
let h1Booking: any; let owner: Actor;
beforeAll(async () => {
  h1 = await hospital('h1'); h2 = await hospital('h2');
  expect(h1.hospitalId).not.toBe(h2.hospitalId);
  h1Provider = await ownProvider(h1, { mode: 'clinic' });
  owner = await newCustomer('Isolation Owner');
  const slot = await findSlot(h1Provider.id, 'clinic', 30 * HOUR);
  h1Booking = bookingOf(ok(await book(owner, { mode: 'clinic', providerId: h1Provider.id, startsAt: slot.startsAt, payMode: 'at_clinic' })));
});

describe('10. Cross-hospital and role isolation', () => {
  test('S90 hospital_admin of H2 cannot read or change H1', async () => {
    const a = h2.admin;
    const id = h1Provider.id;
    for (const [m, p, body] of [
      ['GET', `/hospital/providers/${id}`], ['PATCH', `/hospital/providers/${id}`, { about: 'x' }], ['DELETE', `/hospital/providers/${id}`],
      ['GET', `/hospital/providers/${id}/schedule`], ['PUT', `/hospital/providers/${id}/schedule`, { week: [] }],
      ['POST', `/hospital/providers/${id}/leave`, { from: new Date(Date.now() + 90 * 86400e3).toISOString(), to: new Date(Date.now() + 90 * 86400e3 + 3600e3).toISOString(), reason: 'x' }],
    ] as const) {
      const r = m === 'GET' ? await a.get(p) : m === 'DELETE' ? await a.del(p) : m === 'PUT' ? await a.put(p, body) : m === 'PATCH' ? await a.patch(p, body) : await a.post(p, body);
      denied(r, [403, 404], undefined, `${m} ${p}`);
    }
    const lists = ['/hospital/bookings', '/hospital/providers', '/hospital/staff', '/hospital/lab-tests'];
    for (const p of lists) {
      const r = ok(await a.get(p), p);
      expect(JSON.stringify(r), `${p} of H2 leaks H1 rows`).not.toContain(h1.hospitalId);
      expect(JSON.stringify(r)).not.toContain(h1Booking.id);
    }
    const pay = ok(await h1.admin.get('/hospital/payouts'));
    const sid = items(pay.settlements ?? pay)[0]?.id;
    if (sid) denied(await a.get(`/hospital/settlements/${sid}/statement.csv`), [403, 404], undefined, 'statement csv');
  });

  test('S91 front desk of H2 cannot see or act on H1 bookings', async () => {
    const d = await as('h2_desk');
    const q = ok(await d.get('/desk/queue', { date: h1Booking.startsAt.slice(0, 10) }));
    expect(JSON.stringify(q)).not.toContain(h1Booking.id);
    for (const p of ['check-in', 'no-show']) denied(await d.post(`/desk/bookings/${h1Booking.id}/${p}`), [403, 404], undefined, p);
    denied(await d.post(`/desk/bookings/${h1Booking.id}/reschedule`, { startsAt: h1Booking.startsAt }), [403, 404]);
  });

  test('S92 doctor of H2 cannot act on H1 booking; history needs ShareGrant', async () => {
    const d = await as('h2_doctor');
    const q = ok(await d.get('/doctor/queue', { date: h1Booking.startsAt.slice(0, 10) }));
    expect(JSON.stringify(q)).not.toContain(h1Booking.id);
    for (const p of ['start', 'complete']) denied(await d.post(`/doctor/bookings/${h1Booking.id}/${p}`), [403, 404], undefined, p);
    denied(await d.post(`/doctor/bookings/${h1Booking.id}/prescription`, { diagnosis: 'x', medicines: [] }), [403, 404]);
    denied(await d.get(`/doctor/patients/${h1Booking.patientId}/history`), [403, 404]);
  });

  test('S93 lab staff and collector of the lab cannot touch H1 (non-lab) or other-hospital bookings', async () => {
    const ls = await as('lab_staff');
    const col = await as('collector1');
    denied(await ls.post(`/lab/bookings/${h1Booking.id}/status`, { to: 'checked_in' }), [403, 404, 409]);
    denied(await ls.post(`/lab/bookings/${h1Booking.id}/assign`, { collectorUserId: col.id }), [403, 404, 409]);
    expect(JSON.stringify(ok(await col.get('/lab/collector/today')))).not.toContain(h1Booking.id);
  });

  test('S94 customer A cannot read or change customer B', async () => {
    const other = await newCustomer('Intruder');
    denied(await other.get(`/bookings/${h1Booking.id}`));
    denied(await other.post(`/bookings/${h1Booking.id}/cancel`, { reason: 'x' }));
    denied(await other.post(`/bookings/${h1Booking.id}/reschedule`, { startsAt: h1Booking.startsAt }));
    denied(await other.patch(`/patients/${h1Booking.patientId}`, { name: 'Hacked' }));
    denied(await other.del(`/patients/${h1Booking.patientId}`));
    denied(await other.get(`/bookings/${h1Booking.id}/video-token`), [403, 404, 409]);
    const mine = ok(await other.get('/bookings'));
    expect(JSON.stringify(mine)).not.toContain(h1Booking.id);
  });

  test.each(['h1_admin', 'h1_desk', 'h1_doctor', 'lab_staff', 'collector1'])('S95 partner role %s is refused on /admin/*', async (key) => {
    const a = await as(key);
    for (const p of ['/admin/live', '/admin/bookings', '/admin/partners', '/admin/settlements', '/admin/support/threads', '/admin/users', '/admin/settings', '/admin/audit']) {
      denied(await a.get(p), [403], undefined, `${key} ${p}`);
    }
  });

  test('S95b customer is refused on /admin/*', async () => {
    const c = await newCustomer();
    denied(await c.get('/admin/bookings'), [403]);
    denied(await c.post('/admin/refunds', { bookingId: h1Booking.id, amountPaise: 100, reason: 'customer tries a refund' }), [403]);
  });

  test('S95c (low) authorization is checked before body validation on /admin/*', async () => {
    const c = await newCustomer();
    const v = await c.post('/admin/refunds', { bookingId: h1Booking.id, amountPaise: 100, reason: 'x' });
    expect(v.status, 'a customer should get 403, not a schema error that describes the admin API').toBe(403);
  });

  test('S96 admin sub-role gates', async () => {
    const sup = await as('support'); const fin = await as('finance'); const ops = await as('ops'); const su = await as('super');
    denied(await sup.post('/admin/settlements/run', {}), [403], undefined, 'support runs settlement');
    denied(await fin.patch(`/admin/partners/${h1.hospitalId}`, { action: 'go_live', reason: 'E2E role check' }), [403], undefined, 'finance go-live');
    for (const a of [sup, fin, ops]) { denied(await a.get('/admin/users'), [403]); denied(await a.get('/admin/settings'), [403]); }
    ok(await su.get('/admin/users')); ok(await su.get('/admin/settings'));
  });

  test('S97 wrong-role transitions refused; uh force needs a reason and is audited', async () => {
    const desk = await as('h1_desk');
    denied(await desk.post(`/doctor/bookings/${h1Booking.id}/complete`), [403, 404]);
    denied(await owner.post(`/desk/bookings/${h1Booking.id}/check-in`), [403]);
    const ops = await as('ops');
    const noReason = await ops.post(`/admin/bookings/${h1Booking.id}/transition`, { to: 'cancelled_by_clinic' });
    expect([400, 422]).toContain(noReason.status);
    ok(await ops.post(`/admin/bookings/${h1Booking.id}/transition`, { to: 'cancelled_by_clinic', reason: 'E2E forced cancel' }), 'force with reason');
    const audit = ok(await ops.get('/admin/audit', { entity: 'Booking' }));
    expect(JSON.stringify(audit)).toContain(h1Booking.id);
  });

  test('S98 share consent off → doctor history refused', async () => {
    const c = await newCustomer();
    ok(await c.put('/me/consents', { shareReports: false, whatsapp: true }));
    const d = await as('h1_doctor');
    const pid = items(ok(await c.get('/patients')))[0]?.id;
    denied(await d.get(`/doctor/patients/${pid}/history`), [403, 404]);
  });

  test('S90b public catalogue never exposes partner-private fields', async () => {
    const r = ok(await call('GET', `/providers/${h1Provider.id}`));
    expect(JSON.stringify(r)).not.toMatch(/bankAccountRef|gstin|commissionBps|"pan"/);
  });
});
