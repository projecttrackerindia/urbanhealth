import { BOOKING_STATUSES, TERMINAL, partnerSplit, canTransition } from '@uh/shared';
import { api } from '@/api/endpoints';
import { ApiError, tokens } from '@/api/client';
import { settledBookings } from '@/api/mock/seed';
import { forceTargets } from '@/lib/booking';
import { lineBalances, sumTotals } from '@/lib/settlement';
import { EMAIL, freshMock, signInAs } from './helpers';

const err = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as ApiError; } throw new Error('expected an error'); };

describe('mock data', () => {
  it('seeds 3 live hospitals in Kochi/Bengaluru and ~60 bookings across every status', () => {
    const { db } = freshMock();
    const live = db.hospitals.filter((h) => h.status === 'live');
    expect(live).toHaveLength(3);
    expect(new Set(live.map((h) => h.city))).toEqual(new Set(['Kochi', 'Bengaluru']));
    expect(db.bookings.length).toBeGreaterThanOrEqual(55);
    expect(db.bookings.length).toBeLessThanOrEqual(75);
    for (const s of BOOKING_STATUSES) expect(db.bookings.some((b) => b.status === s), s).toBe(true);
  });

  it('every seeded booking history follows the shared state machine', () => {
    const { db } = freshMock();
    for (const b of db.bookings) {
      const ev = db.events.filter((e) => e.bookingId === b.id).sort((x, y) => x.at.localeCompare(y.at));
      expect(ev[ev.length - 1].to).toBe(b.status);
      for (const e of ev.slice(1)) expect(canTransition(b.type, b.mode, e.from!, e.to, e.actorRole), `${b.code} ${e.from}→${e.to} by ${e.actorRole}`).toEqual({ ok: true });
    }
  });

  it('has support threads with bot transcripts in every queue', () => {
    const { db } = freshMock();
    for (const s of ['bot', 'waiting_human', 'with_human', 'resolved'] as const) expect(db.threads.some((t) => t.status === s)).toBe(true);
    expect(db.messages.filter((m) => m.from === 'bot').length).toBeGreaterThan(5);
  });
});

describe('OTP sign-in', () => {
  beforeEach(() => { freshMock(); });

  it('signs a staff user in with code 123456', async () => {
    const u = await signInAs(EMAIL.super);
    expect(u.role).toBe('uh_super');
    expect((await api.auth.me()).id).toBe(u.id);
  });

  it('blocks a resend within 30 seconds', async () => {
    await api.auth.send({ target: EMAIL.ops, channel: 'email' });
    const e = await err(api.auth.send({ target: EMAIL.ops, channel: 'email' }));
    expect(e.code).toBe('resend_too_soon');
  });

  it('locks the challenge after 5 wrong codes', async () => {
    const ch = await api.auth.send({ target: EMAIL.ops, channel: 'email' });
    for (let i = 0; i < 4; i++) expect((await err(api.auth.verify({ challengeId: ch.challengeId, code: '000000' }))).code).toBe('invalid_code');
    expect((await err(api.auth.verify({ challengeId: ch.challengeId, code: '000000' }))).code).toBe('too_many_attempts');
    expect((await err(api.auth.verify({ challengeId: ch.challengeId, code: '123456' }))).code).toBe('too_many_attempts');
  });

  it('offers email when WhatsApp fails', async () => {
    expect((await err(api.auth.send({ target: '9847010000', channel: 'whatsapp' }))).code).toBe('channel_failed');
  });

  it('refuses admin routes for non-uh roles', async () => {
    await signInAs('admin@periyarcare.example');
    expect((await err(api.live())).status).toBe(403);
  });

  it('refuses admin routes without a session', async () => {
    tokens.set(null);
    expect((await err(api.bookings.list({}))).status).toBe(401);
  });
});

describe('refund caps', () => {
  const bigBooking = () => {
    // a completed online booking with more than ₹2,000 refundable
    const s = freshMock();
    const b = s.db.bookings.find((x) => x.paymentStatus === 'captured' && x.totalPaise > 200000)!;
    expect(b).toBeTruthy();
    return { s, b };
  };

  it('support can refund up to ₹2,000 but not more', async () => {
    const { b } = bigBooking();
    await signInAs(EMAIL.support);
    const e = await err(api.refunds.create({ bookingId: b.id, amountPaise: 200001, reason: 'Goodwill for delay' }));
    expect(e.code).toBe('refund_cap_exceeded');
    const r = await api.refunds.create({ bookingId: b.id, amountPaise: 200000, reason: 'Goodwill for delay' });
    expect(r.amountPaise).toBe(200000);
    expect((await api.bookings.get(b.id)).booking.paymentStatus).toBe('partially_refunded');
  });

  it('finance has no cap but cannot exceed what was paid', async () => {
    const { b } = bigBooking();
    await signInAs(EMAIL.finance);
    expect((await err(api.refunds.create({ bookingId: b.id, amountPaise: b.totalPaise + 1, reason: 'Full refund' }))).code).toBe('exceeds_refundable');
    await api.refunds.create({ bookingId: b.id, amountPaise: b.totalPaise, reason: 'Full refund approved' });
    const d = await api.bookings.get(b.id);
    expect(d.refundablePaise).toBe(0);
    expect(d.booking.paymentStatus).toBe('refunded');
  });

  it('ops cannot refund, and a reason is required', async () => {
    const { b } = bigBooking();
    await signInAs(EMAIL.ops);
    expect((await err(api.refunds.create({ bookingId: b.id, amountPaise: 100, reason: 'Some reason' }))).status).toBe(403);
    await signInAs(EMAIL.super);
    expect((await err(api.refunds.create({ bookingId: b.id, amountPaise: 100, reason: ' ' }))).code).toBe('reason_required');
  });
});

describe('force transition', () => {
  it('requires a reason, writes a BookingEvent and an audit entry', async () => {
    const { db } = freshMock();
    await signInAs(EMAIL.ops);
    const b = db.bookings.find((x) => x.status === 'confirmed' && x.type === 'doctor' && x.mode === 'clinic')!;
    const e = await err(api.bookings.transition(b.id, 'checked_in', ''));
    expect(e.code).toBe('reason_required');
    expect(e.field).toBe('reason');
    expect(db.bookings.find((x) => x.id === b.id)!.status).toBe('confirmed');

    const d = await api.bookings.transition(b.id, 'checked_in', 'Desk tablet offline, patient is at reception');
    expect(d.booking.status).toBe('checked_in');
    const last = d.events[d.events.length - 1];
    expect(last).toMatchObject({ from: 'confirmed', to: 'checked_in', actorRole: 'uh_ops', reason: 'Desk tablet offline, patient is at reception' });
    expect(db.audit[0]).toMatchObject({ action: 'booking.force_transition', entityId: b.id, reason: 'Desk tablet offline, patient is at reception' });
  });

  it('rejects closed bookings and statuses outside the flow', async () => {
    const { db } = freshMock();
    await signInAs(EMAIL.super);
    const done = db.bookings.find((x) => TERMINAL.includes(x.status))!;
    expect((await err(api.bookings.transition(done.id, 'confirmed', 'Reopen please'))).status).toBe(409);
    const clinic = db.bookings.find((x) => x.status === 'confirmed' && x.type === 'doctor' && x.mode === 'clinic')!;
    expect(forceTargets('doctor', 'clinic', 'confirmed')).not.toContain('collector_on_way');
    expect((await err(api.bookings.transition(clinic.id, 'collector_on_way', 'Wrong flow test'))).code).toBe('invalid_transition');
  });

  it('support and finance cannot force', async () => {
    const { db } = freshMock();
    const b = db.bookings.find((x) => x.status === 'confirmed')!;
    for (const who of [EMAIL.support, EMAIL.finance]) {
      await signInAs(who);
      expect((await err(api.bookings.transition(b.id, 'cancelled_by_clinic', 'Not allowed for me'))).status).toBe(403);
    }
  });

  it('forcing a clinic cancellation refunds 100% including the platform fee', async () => {
    const { db } = freshMock();
    await signInAs(EMAIL.ops);
    const b = db.bookings.find((x) => x.status === 'confirmed' && x.paymentStatus === 'captured')!;
    const d = await api.bookings.transition(b.id, 'cancelled_by_clinic', 'Hospital lost power for the day');
    expect(d.refunds.reduce((a, r) => a + r.amountPaise, 0)).toBe(b.totalPaise);
    expect(d.refundablePaise).toBe(0);
    expect(d.notifications.some((n) => n.kind === 'cancelled_by_clinic')).toBe(true);
  });
});

describe('settlements', () => {
  it('every line equals the sum of partnerSplit over its completed bookings, minus refunds', async () => {
    const { db } = freshMock();
    await signInAs(EMAIL.finance);
    const p = await api.settlements.list();
    expect(p.items.length).toBe(3);
    for (const s of p.items) {
      const items = settledBookings(db, s.hospitalId, s.periodFrom, s.periodTo);
      const splits = items.map((b) => partnerSplit(b.feePaise, { commissionBps: b.commissionBps, taxable: b.taxable, tdsBps: db.settings.tds_bps }));
      const ids = new Set(items.map((b) => b.id));
      const refunds = db.refunds.filter((r) => ids.has(r.bookingId)).reduce((a, r) => a + r.amountPaise, 0);
      expect(s.bookings).toBe(items.length);
      expect(s.grossPaise).toBe(splits.reduce((a, x) => a + x.gross, 0));
      expect(s.commissionPaise).toBe(splits.reduce((a, x) => a + x.commission, 0));
      expect(s.gstPaise).toBe(splits.reduce((a, x) => a + x.gstOnCommission, 0));
      expect(s.tcsPaise).toBe(0);
      expect(s.tdsPaise).toBe(splits.reduce((a, x) => a + x.tds, 0));
      expect(s.refundsPaise).toBe(refunds);
      expect(s.netPaise).toBe(splits.reduce((a, x) => a + x.partnerNet, 0) - refunds);
      expect(lineBalances(s)).toBe(true);
    }
    expect(p.totals).toEqual(sumTotals(p.items));
    expect(p.items.some((s) => s.refundsPaise > 0)).toBe(true);
  });

  it('runs, approves, holds with reason and pays with UTR', async () => {
    const { db } = freshMock();
    await signInAs(EMAIL.finance);
    const p = await api.settlements.list();
    const draft = p.items.find((s) => s.status === 'draft')!;
    const rerun = await api.settlements.run(p.periodFrom, p.periodTo);
    expect(rerun.items.find((s) => s.id === draft.id)!.netPaise).toBe(draft.netPaise);
    expect((await err(api.settlements.pay(draft.id, 'HDFCN52026121812345'))).code).toBe('invalid_state');
    expect((await err(api.settlements.hold(draft.id, ''))).code).toBe('reason_required');
    await api.settlements.approve(draft.id);
    expect((await err(api.settlements.pay(draft.id, 'bad'))).field).toBe('utr');
    const paid = await api.settlements.pay(draft.id, 'hdfcn52026121812345');
    expect(paid).toMatchObject({ status: 'paid', utr: 'HDFCN52026121812345' });
    expect(db.audit.slice(0, 2).map((a) => a.action)).toEqual(['settlement.pay', 'settlement.approve']);
  });

  it('ops and support cannot see or approve settlements', async () => {
    freshMock();
    await signInAs(EMAIL.ops);
    expect((await err(api.settlements.list())).status).toBe(403);
    await signInAs(EMAIL.support);
    expect((await err(api.settlements.approve('x'))).status).toBe(403);
  });
});

describe('support, partners, users, settings', () => {
  it('support assigns, replies and resolves', async () => {
    const { db } = freshMock();
    const me = await signInAs(EMAIL.support);
    const list = await api.support.list({ status: 'waiting_human' });
    expect(list.items.length).toBeGreaterThan(0);
    expect(list.items[0].slaDueAt).toBeTruthy();
    const t = list.items[0];
    const a = await api.support.assign(t.id);
    expect(a.thread).toMatchObject({ status: 'with_human', assignedTo: me.id });
    await api.support.reply(t.id, 'Hi, I am on it.');
    const r = await api.support.resolve(t.id, 'Rebooked');
    expect(r.thread.status).toBe('resolved');
    expect(db.audit.map((x) => x.action)).toEqual(expect.arrayContaining(['support.assign', 'support.reply', 'support.resolve']));
  });

  it('partners: verify docs, review flag from 3 clinic cancellations, go-live gate, commission', async () => {
    freshMock();
    await signInAs(EMAIL.ops);
    const list = await api.partners.list({ status: 'review' });
    expect(list.items.map((h) => h.id)).toEqual(['hsp_periyar']);
    expect(list.items[0].clinicCancellations7d).toBeGreaterThanOrEqual(3);
    const wf = await api.partners.get('hsp_whitefield');
    expect(wf.goLiveBlockers.length).toBeGreaterThan(0);
    expect((await err(api.partners.goLive('hsp_whitefield', 'All good now'))).code).toBe('not_ready');
    const doc = wf.documents.find((d) => d.status === 'uploaded')!;
    expect((await err(api.partners.rejectDoc('hsp_whitefield', doc.id, ''))).code).toBe('reason_required');
    const after = await api.partners.verifyDoc('hsp_whitefield', doc.id);
    expect(after.documents.find((d) => d.id === doc.id)!.status).toBe('verified');
    expect((await err(api.partners.commission('hsp_malabar', 1500, 'Renewal'))).status).toBe(403);
    await signInAs(EMAIL.finance);
    expect((await api.partners.commission('hsp_malabar', 1500, 'Renewal terms')).hospital.commissionBps).toBe(1500);
    await signInAs(EMAIL.ops);
    const cleared = await api.partners.clearReview('hsp_periyar', 'Spoke to the medical director');
    expect(cleared.reviewFlag).toBe(false);
  });

  it('users and settings are super only, with reasons', async () => {
    freshMock();
    await signInAs(EMAIL.finance);
    expect((await err(api.users.list())).status).toBe(403);
    expect((await err(api.settings.get())).status).toBe(403);
    await signInAs(EMAIL.super);
    const s = await api.settings.get();
    expect((await err(api.settings.put({ ...s, platform_fee_paise: 2900 }, ''))).code).toBe('reason_required');
    expect((await err(api.settings.put({ ...s, bot_refund_cap_paise: 60000 }, 'Raise cap'))).status).toBe(400);
    expect((await api.settings.put({ ...s, platform_fee_paise: 2900 }, 'New pricing approved')).platform_fee_paise).toBe(2900);
    const u = await api.users.invite({ name: 'New Person', email: 'new@urbanhealth.in', role: 'uh_support' });
    expect((await err(api.users.update(u.id, { role: 'uh_ops' }as never))).code).toBe('reason_required');
    expect((await api.users.update(u.id, { role: 'uh_ops', reason: 'Moved to ops team' })).role).toBe('uh_ops');
    const audit = await api.audit({ action: 'user.' });
    expect(audit.items[0]).toMatchObject({ action: 'user.update', reason: 'Moved to ops team' });
  });

  it('bookings list filters and paginates by cursor', async () => {
    freshMock();
    await signInAs(EMAIL.ops);
    const p1 = await api.bookings.list({ limit: 10 });
    expect(p1.items).toHaveLength(10);
    const p2 = await api.bookings.list({ limit: 10, cursor: p1.nextCursor! });
    expect(p2.items[0].id).not.toBe(p1.items[0].id);
    const code = p1.items[3].code;
    expect((await api.bookings.list({ q: code.toLowerCase() })).items[0].code).toBe(code);
    const lab = await api.bookings.list({ type: 'lab', limit: 100 });
    expect(lab.items.every((b) => b.type === 'lab')).toBe(true);
    const csv = await api.bookings.exportCsv({ type: 'lab' });
    expect(csv.split('\r\n').filter(Boolean)).toHaveLength(lab.items.length + 1);
  });
});

describe('mock uses the API paths', () => {
  it('invites a partner as a draft and reviews documents via {status}', async () => {
    const { db } = freshMock();
    await signInAs(EMAIL.ops);
    await api.partners.invite({ name: 'Kakkanad Kids Clinic', email: 'owner@kkc.example', phone: '9847011223', city: 'Kochi', type: 'clinic' });
    const row = (await api.partners.list({ status: 'draft' })).items.find((h) => h.name === 'Kakkanad Kids Clinic');
    expect(row).toBeTruthy();
    const wf = await api.partners.get('hsp_whitefield');
    const doc = wf.documents.find((d) => d.status === 'uploaded')!;
    expect((await err(api.partners.rejectDoc('hsp_whitefield', doc.id, ''))).code).toBe('reason_required');
    expect((await api.partners.verifyDoc('hsp_whitefield', doc.id)).documents.find((d) => d.id === doc.id)!.status).toBe('verified');
    expect(db.audit[0].action).toBe('document.verified');
    const live = (await api.partners.list({ status: 'live' })).items[0];
    expect((await err(api.partners.pause(live.id, ''))).code).toBe('reason_required');
    expect((await api.partners.pause(live.id, 'Licence lapsed')).hospital.status).toBe('paused');
    expect((await api.partners.resume(live.id, 'Licence renewed')).hospital.status).toBe('live');
    const fk = await api.partners.reject('hsp_fortkochi', 'Not a medical facility');
    expect(fk).toMatchObject({ hospital: { status: 'rejected' }, rejectReason: 'Not a medical facility' });
  });
});
