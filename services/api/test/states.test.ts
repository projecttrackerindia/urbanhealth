import { beforeEach, describe, expect, it } from 'vitest';
import { api, at, day, clock, prisma, resetDb, getApp, makeWorld, doctorBooking, labBooking, assertLedgerBalanced, type World } from './helpers.js';
import { videoDoctorLate, noShowSweep, paymentExpiry } from '../src/jobs/index.js';

let w: World;
beforeEach(async () => { await resetDb(); await getApp(); w = await makeWorld(); });
const status = async (id: string) => (await prisma.booking.findUniqueOrThrow({ where: { id } })).status;
const events = async (id: string) => (await prisma.bookingEvent.findMany({ where: { bookingId: id }, orderBy: { at: 'asc' } })).map((e) => `${e.from ?? '∅'}>${e.to}:${e.actorRole}`);

describe('doctor clinic flow via the API', () => {
  it('pending_payment → confirmed → checked_in → with_doctor → completed, every step evented', async () => {
    const b = await doctorBooking(w);
    expect((await api(w.sA.desk).post(`/v1/desk/bookings/${b.id}/check-in`, {})).statusCode).toBe(200);
    expect((await api(w.docA.u).post(`/v1/doctor/bookings/${b.id}/start`)).body.booking.status).toBe('with_doctor');
    expect((await api(w.docA.u).post(`/v1/doctor/bookings/${b.id}/complete`)).body.booking.status).toBe('completed');
    expect(await events(b.id)).toEqual(['∅>pending_payment:customer', 'pending_payment>confirmed:system', 'confirmed>checked_in:front_desk', 'checked_in>with_doctor:doctor', 'with_doctor>completed:doctor']);
    const bk = await prisma.booking.findUniqueOrThrow({ where: { id: b.id } });
    expect(bk.releasedAt).not.toBeNull();
  });

  it('front desk may send the patient in (checked_in → with_doctor)', async () => {
    const b = await doctorBooking(w);
    await api(w.sA.desk).post(`/v1/desk/bookings/${b.id}/check-in`, {});
    expect((await api(w.sA.desk).post(`/v1/desk/bookings/${b.id}/send-in`)).body.booking.status).toBe('with_doctor');
  });

  it('hospital admin may check in', async () => {
    const b = await doctorBooking(w);
    expect((await api(w.sA.admin).post(`/v1/desk/bookings/${b.id}/check-in`, {})).body.booking.status).toBe('checked_in');
  });

  it('role checks: doctor cannot check in, desk cannot complete, customer cannot start', async () => {
    const b = await doctorBooking(w);
    expect((await api(w.docA.u).post(`/v1/desk/bookings/${b.id}/check-in`, {})).statusCode).toBe(403);
    await api(w.sA.desk).post(`/v1/desk/bookings/${b.id}/check-in`, {});
    await api(w.docA.u).post(`/v1/doctor/bookings/${b.id}/start`);
    expect((await api(w.sA.desk).post(`/v1/desk/bookings/${b.id}/send-in`)).statusCode).toBe(409);
    expect((await api(w.c1.u).post(`/v1/doctor/bookings/${b.id}/start`)).statusCode).toBe(403);
    // Another doctor of the same hospital cannot touch it.
    expect((await api(w.docA2.u).post(`/v1/doctor/bookings/${b.id}/complete`)).statusCode).toBe(404);
  });

  it('invalid moves: complete before start, check in twice', async () => {
    const b = await doctorBooking(w);
    const r = await api(w.docA.u).post(`/v1/doctor/bookings/${b.id}/complete`);
    expect(r.statusCode).toBe(409);
    expect(r.body.error.code).toBe('invalid_transition');
    await api(w.sA.desk).post(`/v1/desk/bookings/${b.id}/check-in`, {});
    expect((await api(w.sA.desk).post(`/v1/desk/bookings/${b.id}/check-in`, {})).statusCode).toBe(409);
  });

  it('side exits: no_show from confirmed and from checked_in (desk)', async () => {
    const a = await doctorBooking(w);
    expect((await api(w.sA.desk).post(`/v1/desk/bookings/${a.id}/no-show`)).body.booking.status).toBe('no_show');
    const b = await doctorBooking(w, { time: '10:15' });
    await api(w.sA.desk).post(`/v1/desk/bookings/${b.id}/check-in`, {});
    expect((await api(w.sA.desk).post(`/v1/desk/bookings/${b.id}/no-show`, { reason: 'left' })).body.booking.status).toBe('no_show');
  });

  it('cancelled_by_clinic by hospital admin, front desk and doctor: 100% refund incl. platform fee + next free slot', async () => {
    for (const [who, url] of [[w.sA.admin, 'hospital'], [w.sA.desk, 'hospital'], [w.docA.u, 'doctor']] as const) {
      const b = await doctorBooking(w, { time: who === w.sA.admin ? '09:00' : who === w.sA.desk ? '09:15' : '09:30' });
      const r = await api(who).post(`/v1/${url}/bookings/${b.id}/cancel`, { reason: 'Doctor unwell' });
      expect(r.statusCode).toBe(200);
      expect(r.body.booking.status).toBe('cancelled_by_clinic');
      const ref = await prisma.refund.findFirstOrThrow({ where: { bookingId: b.id } });
      expect(ref).toMatchObject({ amountPaise: 51900, rule: 'clinic_cancel_full' });
      expect(await assertLedgerBalanced(b.id)).toEqual({ ledger: 0, gateway: 0 });
    }
    const n = await prisma.notification.findFirstOrThrow({ where: { kind: 'booking_cancelled_by_clinic' } });
    expect(n.body).toContain('Next free slot');
    const wa = await prisma.outbox.findFirstOrThrow({ where: { template: 'uh_cancelled_by_clinic' } });
    expect((wa.payload as any).params[2]).not.toBe('none this week');
  });

  it('three clinic cancellations in 7 days set the hospital review flag', async () => {
    for (const t of ['09:00', '09:15', '09:30']) {
      const b = await doctorBooking(w, { time: t });
      await api(w.sA.admin).post(`/v1/hospital/bookings/${b.id}/cancel`, {});
    }
    expect((await prisma.hospital.findUniqueOrThrow({ where: { id: w.A.h.id } })).reviewFlag).toBe(true);
    expect((await prisma.hospital.findUniqueOrThrow({ where: { id: w.B.h.id } })).reviewFlag).toBe(false);
  });

  it('cross-hospital: hospital B staff cannot move hospital A bookings', async () => {
    const b = await doctorBooking(w);
    expect((await api(w.sB.desk).post(`/v1/desk/bookings/${b.id}/check-in`, {})).statusCode).toBe(403);
    expect((await api(w.sB.admin).post(`/v1/hospital/bookings/${b.id}/cancel`, {})).statusCode).toBe(403);
    expect((await api(w.docB.u).post(`/v1/doctor/bookings/${b.id}/start`)).statusCode).toBe(404);
    expect(await status(b.id)).toBe('confirmed');
  });
});

describe('video flow via the API', () => {
  it('confirmed → waiting_room (customer joins) → in_call (doctor) → completed', async () => {
    const b = await doctorBooking(w, { mode: 'video' });
    clock.set(new Date(b.startsAt.getTime() - 5 * 60_000));
    await api(w.c1.u).get(`/v1/bookings/${b.id}/video-token`);
    expect(await status(b.id)).toBe('waiting_room');
    expect((await api(w.docA.u).post(`/v1/doctor/bookings/${b.id}/start`)).body.booking.status).toBe('in_call');
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).doctorJoinedAt).not.toBeNull();
    expect((await api(w.docA.u).post(`/v1/doctor/bookings/${b.id}/complete`)).body.booking.status).toBe('completed');
  });

  it('confirmed → in_call directly when the doctor starts first; a video room id is set on confirm', async () => {
    const b = await doctorBooking(w, { mode: 'video' });
    expect(b.videoRoomId).toMatch(/^room_/);
    expect((await api(w.docA.u).post(`/v1/doctor/bookings/${b.id}/start`)).body.booking.status).toBe('in_call');
  });

  it('doctor no-show (patient never joined) from confirmed and waiting_room', async () => {
    const a = await doctorBooking(w, { mode: 'video' });
    expect((await api(w.docA.u).post(`/v1/doctor/bookings/${a.id}/no-show`)).body.booking.status).toBe('no_show');
    const b = await doctorBooking(w, { mode: 'video', time: '19:15' });
    clock.set(new Date(b.startsAt.getTime() - 60_000));
    await api(w.c1.u).get(`/v1/bookings/${b.id}/video-token`);
    expect((await api(w.docA.u).post(`/v1/doctor/bookings/${b.id}/no-show`)).body.booking.status).toBe('no_show');
  });

  it('doctor late 15 min: job cancels as clinic with automatic full refund', async () => {
    const b = await doctorBooking(w, { mode: 'video' });
    clock.set(new Date(b.startsAt.getTime() - 60_000));
    await api(w.c1.u).get(`/v1/bookings/${b.id}/video-token`);
    clock.set(new Date(b.startsAt.getTime() + 14 * 60_000));
    expect((await videoDoctorLate(clock.now())).moved).toBe(0);
    clock.set(new Date(b.startsAt.getTime() + 16 * 60_000));
    expect((await videoDoctorLate(clock.now())).moved).toBe(1);
    expect(await status(b.id)).toBe('cancelled_by_clinic');
    expect((await prisma.refund.findFirstOrThrow({ where: { bookingId: b.id } })).amountPaise).toBe(41900);
  });

  it('dietitian video: in_call → completed by the dietitian; the doctor role cannot', async () => {
    const b = await doctorBooking(w, { provider: w.dietA.p, mode: 'video', time: '19:30' });
    expect(b.code).toMatch(/^D/);
    expect((await api(w.dietA.u).post(`/v1/doctor/bookings/${b.id}/start`)).body.booking.status).toBe('in_call');
    expect((await api(w.dietA.u).post(`/v1/doctor/bookings/${b.id}/complete`)).body.booking.status).toBe('completed');
  });
});

describe('lab flows via the API', () => {
  it('home: confirmed → collector_assigned → (reassign) → on_way → sample_collected → processing → report_ready', async () => {
    const b = await labBooking(w);
    const lab = api(w.sL.lab);
    expect((await lab.post(`/v1/lab/bookings/${b.id}/assign`, { collectorUserId: w.sL.collector.id, etaMin: 20 })).body.booking.status).toBe('collector_assigned');
    expect((await lab.post(`/v1/lab/bookings/${b.id}/assign`, { collectorUserId: w.sL.collector2.id })).body.booking.collectorUserId).toBe(w.sL.collector2.id);
    // The first collector lost the visit.
    expect((await api(w.sL.collector).post(`/v1/lab/bookings/${b.id}/status`, { to: 'collector_on_way' })).statusCode).toBe(403);
    expect((await api(w.sL.collector2).post(`/v1/lab/bookings/${b.id}/status`, { to: 'collector_on_way', etaMin: 15 })).body.booking.status).toBe('collector_on_way');
    const n = await prisma.notification.findFirstOrThrow({ where: { kind: 'collector_on_way' } });
    expect(n.body).toContain('15 min');
    expect((await api(w.sL.collector2).post(`/v1/lab/bookings/${b.id}/status`, { to: 'sample_collected' })).body.booking.status).toBe('sample_collected');
    expect((await api(w.sL.collector2).post(`/v1/lab/bookings/${b.id}/status`, { to: 'processing' })).statusCode).toBe(403);
    expect((await lab.post(`/v1/lab/bookings/${b.id}/status`, { to: 'processing' })).body.booking.status).toBe('processing');
    expect((await lab.post(`/v1/lab/bookings/${b.id}/status`, { to: 'report_ready' })).body.error.code).toBe('upload_report');
    const rep = await lab.post(`/v1/lab/bookings/${b.id}/report`, { fileBase64: Buffer.from('%PDF-1.4 report').toString('base64'), summary: { inRange: 10, flagged: 2 } });
    expect(rep.body.booking.status).toBe('report_ready');
    expect(rep.body.report).toMatchObject({ status: 'ready', summary: { inRange: 10, flagged: 2 } });
    expect(await prisma.notification.count({ where: { kind: 'report_ready' } })).toBe(1);
    const f = await api(w.c1.u).get(`/v1/reports/${rep.body.report.id}/file`);
    expect(f.body.url).toContain('/v1/files/get?key=');
  });

  it('home side exits: no_show on the doorstep; sample_rejected gives a free re-collection booking', async () => {
    const a = await labBooking(w);
    await api(w.sL.lab).post(`/v1/lab/bookings/${a.id}/assign`, { collectorUserId: w.sL.collector.id });
    await api(w.sL.collector).post(`/v1/lab/bookings/${a.id}/status`, { to: 'collector_on_way' });
    expect((await api(w.sL.collector).post(`/v1/lab/bookings/${a.id}/status`, { to: 'no_show' })).body.booking.status).toBe('no_show');

    const b = await labBooking(w, { time: '08:30' });
    await api(w.sL.lab).post(`/v1/lab/bookings/${b.id}/assign`, { collectorUserId: w.sL.collector.id });
    await api(w.sL.collector).post(`/v1/lab/bookings/${b.id}/status`, { to: 'collector_on_way' });
    await api(w.sL.collector).post(`/v1/lab/bookings/${b.id}/status`, { to: 'sample_collected' });
    expect((await api(w.sL.lab).post(`/v1/lab/bookings/${b.id}/status`, { to: 'sample_rejected', reason: 'haemolysed' })).body.booking.status).toBe('sample_rejected');
    const re = await prisma.booking.findFirstOrThrow({ where: { freeRecollectionOfId: b.id } });
    expect(re).toMatchObject({ status: 'confirmed', totalPaise: 0, code: expect.stringMatching(/^L/) });

    const c = await labBooking(w, { time: '09:00' });
    for (const [who, to] of [[w.sL.lab, 'collector_assigned'], [w.sL.collector, 'collector_on_way'], [w.sL.collector, 'sample_collected'], [w.sL.lab, 'processing'], [w.sL.lab, 'sample_rejected']] as const) {
      if (to === 'collector_assigned') await api(who).post(`/v1/lab/bookings/${c.id}/assign`, { collectorUserId: w.sL.collector.id });
      else expect((await api(who).post(`/v1/lab/bookings/${c.id}/status`, { to })).statusCode).toBe(200);
    }
  });

  it('home: customer and lab may cancel after a collector is assigned; reschedule too', async () => {
    const a = await labBooking(w);
    await api(w.sL.lab).post(`/v1/lab/bookings/${a.id}/assign`, { collectorUserId: w.sL.collector.id });
    expect((await api(w.c1.u).post(`/v1/bookings/${a.id}/cancel`, {})).body.booking.status).toBe('cancelled_by_patient');
    const b = await labBooking(w, { time: '08:30' });
    await api(w.sL.lab).post(`/v1/lab/bookings/${b.id}/assign`, { collectorUserId: w.sL.collector.id });
    expect((await api(w.sL.lab).post(`/v1/hospital/bookings/${b.id}/cancel`, {})).body.booking.status).toBe('cancelled_by_clinic');
    const c = await labBooking(w, { time: '09:00' });
    await api(w.sL.lab).post(`/v1/lab/bookings/${c.id}/assign`, { collectorUserId: w.sL.collector.id });
    expect((await api(w.c1.u).post(`/v1/bookings/${c.id}/reschedule`, { startsAt: at(day(3), '09:00') })).statusCode).toBe(200);
  });

  it('assign: only an active collector of the same lab', async () => {
    const b = await labBooking(w);
    expect((await api(w.sL.lab).post(`/v1/lab/bookings/${b.id}/assign`, { collectorUserId: w.sA.collector.id })).statusCode).toBe(403);
    expect((await api(w.sL.lab).post(`/v1/lab/bookings/${b.id}/assign`, { collectorUserId: w.sL.lab.id })).body.error.code).toBe('not_a_collector');
    expect((await api(w.sA.lab).post(`/v1/lab/bookings/${b.id}/assign`, { collectorUserId: w.sA.collector.id })).statusCode).toBe(403);
  });

  it('lab visit: confirmed → checked_in → sample_collected → processing → report_ready; no_show from confirmed', async () => {
    const b = await labBooking(w, { mode: 'lab_visit', time: '10:00' });
    expect((await api(w.sL.lab).post(`/v1/desk/bookings/${b.id}/check-in`, {})).body.booking.status).toBe('checked_in');
    expect((await api(w.sL.lab).post(`/v1/lab/bookings/${b.id}/status`, { to: 'sample_collected' })).statusCode).toBe(200);
    expect((await api(w.sL.lab).post(`/v1/lab/bookings/${b.id}/report`, { fileBase64: Buffer.from('x').toString('base64'), summary: { inRange: 3, flagged: 0 } })).body.booking.status).toBe('report_ready');
    expect(await events(b.id)).toContain('sample_collected>processing:lab_staff');
    // collector moves are not part of the lab-visit flow
    const c = await labBooking(w, { mode: 'lab_visit', time: '10:30' });
    expect((await api(w.sL.lab).post(`/v1/lab/bookings/${c.id}/assign`, { collectorUserId: w.sL.collector.id })).statusCode).toBe(409);
    expect((await api(w.sL.lab).post(`/v1/lab/bookings/${c.id}/status`, { to: 'no_show' })).body.booking.status).toBe('no_show');
  });
});

describe('system moves (jobs)', () => {
  it('payment expiry after 15 minutes', async () => {
    const b = await doctorBooking(w, {}, 'none');
    expect((await paymentExpiry(new Date(Date.now() + 10 * 60_000))).moved).toBe(0);
    expect((await paymentExpiry(new Date(Date.now() + 16 * 60_000))).moved).toBe(1);
    expect(await status(b.id)).toBe('payment_failed');
    expect((await prisma.payment.findFirstOrThrow({ where: { bookingId: b.id } })).status).toBe('failed');
  });

  it('no-show sweep 30 min after the end for confirmed (not checked-in) bookings; skips home lab visits', async () => {
    const a = await doctorBooking(w);
    const b = await doctorBooking(w, { time: '10:15' });
    await api(w.sA.desk).post(`/v1/desk/bookings/${b.id}/check-in`, {});
    const l = await labBooking(w);
    clock.set(new Date(a.endsAt.getTime() + 31 * 60_000 + 86_400_000));
    const r = await noShowSweep(clock.now());
    expect(r.moved).toBe(1);
    expect(await status(a.id)).toBe('no_show');
    expect(await status(b.id)).toBe('checked_in');
    expect(await status(l.id)).toBe('confirmed');
  });
});

describe('Urban Health force transitions', () => {
  it('any non-terminal move with a reason; audited; terminal states are final', async () => {
    const b = await doctorBooking(w);
    const noReason = await api(w.uh.ops).post(`/v1/admin/bookings/${b.id}/transition`, { to: 'completed', reason: '' });
    expect(noReason.statusCode).toBe(400);
    const r = await api(w.uh.ops).post(`/v1/admin/bookings/${b.id}/transition`, { to: 'completed', reason: 'Visit happened, desk forgot' });
    expect(r.body.booking.status).toBe('completed');
    expect(await prisma.auditLog.count({ where: { action: 'booking.force_transition', entityId: b.id } })).toBe(1);
    const again = await api(w.uh.super).post(`/v1/admin/bookings/${b.id}/transition`, { to: 'confirmed', reason: 'undo' });
    expect(again.body.error.code).toBe('invalid_transition');
  });

  it('cannot force to a status from another flow', async () => {
    const b = await doctorBooking(w);
    expect((await api(w.uh.ops).post(`/v1/admin/bookings/${b.id}/transition`, { to: 'collector_on_way', reason: 'test' })).statusCode).toBe(409);
  });

  it('UH cancel = Urban Health cancellation: full refund incl. platform fee', async () => {
    const b = await doctorBooking(w);
    await api(w.uh.ops).post(`/v1/admin/bookings/${b.id}/transition`, { to: 'cancelled_by_clinic', reason: 'Clinic closed by flood' });
    expect(await prisma.refund.findFirstOrThrow({ where: { bookingId: b.id } })).toMatchObject({ amountPaise: 51900, rule: 'clinic_cancel_full' });
  });

  it('custom refund on force-cancel is capped by role', async () => {
    const b = await doctorBooking(w);
    expect((await api(w.uh.ops).post(`/v1/admin/bookings/${b.id}/transition`, { to: 'cancelled_by_patient', reason: 'goodwill', refundPaise: 1000 })).body.error.code).toBe('refund_cap_exceeded');
    await prisma.setting.create({ data: { key: 'support_refund_cap_paise', value: 200000 } });
    const r = await api(w.uh.super).post(`/v1/admin/bookings/${b.id}/transition`, { to: 'cancelled_by_patient', reason: 'goodwill', refundPaise: 51900 });
    expect(r.statusCode).toBe(200);
    expect(await prisma.refund.findFirstOrThrow({ where: { bookingId: b.id } })).toMatchObject({ amountPaise: 51900, rule: 'override' });
  });

  it('only uh_ops and uh_super may force; support, finance and partners get 403', async () => {
    const b = await doctorBooking(w);
    for (const u of [w.uh.support, w.uh.finance]) expect((await api(u).post(`/v1/admin/bookings/${b.id}/transition`, { to: 'completed', reason: 'x x x' })).statusCode).toBe(403);
    expect((await api(w.sA.admin).post(`/v1/admin/bookings/${b.id}/transition`, { to: 'completed', reason: 'x x x' })).statusCode).toBe(403);
  });
});
