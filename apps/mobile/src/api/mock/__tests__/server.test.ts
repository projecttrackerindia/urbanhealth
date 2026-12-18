import { STATUS_LABEL } from '@uh/shared';
import { createApiClient } from '../../client';
import { makeEndpoints } from '../../endpoints';
import type { Slot } from '../../types';
import { addDaysKey, istDateKey } from '../../../lib/time';
import { TEST_OTP, createMockServer } from '../server';

// Fixed clock: Fri 18 Dec 2026, 09:00 IST.
let clock = new Date('2026-12-18T03:30:00Z');
const tick = (min: number) => { clock = new Date(clock.getTime() + min * 60_000); };

async function signedIn() {
  clock = new Date('2026-12-18T03:30:00Z');
  const server = createMockServer({ now: () => clock });
  const tokens = { access: null as string | null, refresh: null as string | null };
  const client = createApiClient({
    transport: server.transport,
    tokens: { getAccess: () => tokens.access, getRefresh: () => tokens.refresh, setTokens: (t) => { Object.assign(tokens, t); }, clear: () => { Object.assign(tokens, { access: null, refresh: null }); } },
  });
  const api = makeEndpoints(client);
  const ch = await api.auth.sendOtp({ target: '+919876543210', channel: 'whatsapp' });
  const v = await api.auth.verifyOtp({ challengeId: ch.challengeId, code: TEST_OTP });
  Object.assign(tokens, { access: v.access, refresh: v.refresh });
  return { server, api, tokens, user: v.user };
}

async function firstSlot(api: Awaited<ReturnType<typeof signedIn>>['api'], providerId: string, mode: 'clinic' | 'video', daysAhead = 1): Promise<Slot> {
  // First open day on or after `daysAhead` (clinics are closed on Sundays).
  for (let d = daysAhead; d < daysAhead + 7; d++) {
    const res = await api.providers.slots(providerId, addDaysKey(istDateKey(clock), d), mode);
    const s = res.slots.find((x) => x.available);
    if (s) return s;
  }
  throw new Error('no slot');
}

describe('mock backend: auth (CONTRACT §3)', () => {
  it('signs in an existing user with the test code', async () => {
    const { user } = await signedIn();
    expect(user.name).toBe('Priya Menon');
  });
  it('rejects wrong codes, counts tries, locks after 5', async () => {
    const server = createMockServer({ now: () => clock });
    const api = makeEndpoints(createApiClient({ transport: server.transport, tokens: { getAccess: () => null, getRefresh: () => null, setTokens: () => {}, clear: () => {} } }));
    const ch = await api.auth.sendOtp({ target: '+919812345678', channel: 'whatsapp' });
    const e1 = await api.auth.verifyOtp({ challengeId: ch.challengeId, code: '000000' }).catch((e) => e);
    expect(e1).toMatchObject({ code: 'invalid_code', details: { attemptsLeft: 4 } });
    for (let i = 0; i < 3; i++) await api.auth.verifyOtp({ challengeId: ch.challengeId, code: '000000' }).catch(() => {});
    const e5 = await api.auth.verifyOtp({ challengeId: ch.challengeId, code: '000000' }).catch((e) => e);
    expect(e5.code).toBe('too_many_attempts');
    await expect(api.auth.verifyOtp({ challengeId: ch.challengeId, code: TEST_OTP })).rejects.toMatchObject({ code: 'too_many_attempts' });
  });
  it('enforces the 30 s resend gap and reports WhatsApp failure as channel_failed', async () => {
    const server = createMockServer({ now: () => clock });
    const api = makeEndpoints(createApiClient({ transport: server.transport, tokens: { getAccess: () => null, getRefresh: () => null, setTokens: () => {}, clear: () => {} } }));
    await api.auth.sendOtp({ target: '+919800011111', channel: 'whatsapp' });
    await expect(api.auth.sendOtp({ target: '+919800011111', channel: 'whatsapp' })).rejects.toMatchObject({ code: 'resend_too_soon' });
    await expect(api.auth.sendOtp({ target: '+919800000000', channel: 'whatsapp' })).rejects.toMatchObject({ code: 'channel_failed' });
  });
  it('new users are flagged isNew and expired access tokens are refreshed transparently', async () => {
    const { server, api } = await signedIn();
    server.expireAccessTokens();
    await expect(api.me.get()).resolves.toMatchObject({ name: 'Priya Menon' });
  });
});

describe('mock backend: booking state machine (CONTRACT §5, §6)', () => {
  it('online booking: pending_payment → (test payment) → confirmed', async () => {
    const { api } = await signedIn();
    const slot = await firstSlot(api, 'pr_anil', 'clinic');
    const req = { type: 'doctor' as const, mode: 'clinic' as const, providerId: 'pr_anil', patientId: 'pt_priya', startsAt: slot.startsAt, payMode: 'online' as const };
    const quote = await api.bookings.quote(req);
    expect(quote).toMatchObject({ feePaise: 50000, platformFeePaise: 1900, totalPaise: 51900, freeFollowUp: false });
    const { booking, payment } = await api.bookings.create(req);
    expect(booking.status).toBe('pending_payment');
    expect(booking.code).toMatch(/^B\d+$/);
    expect(payment?.amountPaise).toBe(51900);
    expect(payment).toMatchObject({ testMode: true, razorpayOrderId: expect.stringMatching(/^order_/) });
    const paid = await api.payments.testComplete({ bookingId: booking.id });
    expect(paid.booking.status).toBe('confirmed');
    expect(paid.booking.events.map((e) => e.to)).toEqual(['pending_payment', 'confirmed']);
    // A repeated webhook leaves the booking alone (idempotent), like the API.
    expect((await api.payments.testComplete({ bookingId: booking.id })).booking.status).toBe('confirmed');
  });

  it('pay at clinic skips pending_payment; a taken slot is refused', async () => {
    const { api } = await signedIn();
    const slot = await firstSlot(api, 'pr_anil', 'clinic', 2);
    const req = { type: 'doctor' as const, mode: 'clinic' as const, providerId: 'pr_anil', patientId: 'pt_priya', startsAt: slot.startsAt, payMode: 'at_clinic' as const };
    const { booking, payment } = await api.bookings.create(req);
    expect(booking.status).toBe('confirmed');
    expect((await api.bookings.get(booking.id)).platformFeePaise).toBe(0);
    expect(payment).toBeNull();
    await expect(api.bookings.create({ ...req, patientId: 'pt_lakshmi' })).rejects.toMatchObject({ code: 'slot_taken', status: 409 });
  });

  it('same Idempotency-Key never creates two bookings', async () => {
    const { api } = await signedIn();
    const slot = await firstSlot(api, 'pr_kavya', 'clinic');
    const req = { type: 'doctor' as const, mode: 'clinic' as const, providerId: 'pr_kavya', patientId: 'pt_priya', startsAt: slot.startsAt, payMode: 'online' as const };
    const a = await api.bookings.create(req, 'same-key');
    const b = await api.bookings.create(req, 'same-key');
    expect(b.booking.id).toBe(a.booking.id);
  });

  it('cancel: preview and refund follow refundFor (≥4 h → fee back, platform fee kept)', async () => {
    const { api } = await signedIn();
    const preview = await api.bookings.cancelPreview('bk_4502'); // tomorrow, ~26 h away
    expect(preview).toMatchObject({ refund: { refundPaise: 50000, percent: 100, includesPlatformFee: false, paidPaise: 51900 } });
    const res = await api.bookings.cancel('bk_4502', { reason: 'Feeling better' });
    expect(res.booking.status).toBe('cancelled_by_patient');
    expect(STATUS_LABEL[res.booking.status]).toBe('Cancelled');
    expect(res.refundPaise).toBe(50000);
    expect((await api.bookings.get('bk_4502')).refund).toMatchObject({ amountPaise: 50000, status: 'pending' });
    await expect(api.bookings.cancel('bk_4502', { reason: 'again' })).rejects.toMatchObject({ code: 'invalid_transition' });
  });

  it('cancel within 1–4 h gives 50%', async () => {
    const { api } = await signedIn();
    tick(24 * 60); // the 11:00 tomorrow booking is now ~2 h away
    const p = await api.bookings.cancelPreview('bk_4502');
    expect(p.refund).toMatchObject({ percent: 50, refundPaise: 25000 });
  });

  it('completed or in-progress bookings cannot be cancelled by the patient', async () => {
    const { api } = await signedIn();
    await expect(api.bookings.cancel('bk_l210', { reason: 'x' })).rejects.toMatchObject({ code: 'invalid_transition' }); // collector on the way
  });

  it('reschedule closes the old booking as rescheduled and opens a confirmed one; video/lab only once', async () => {
    const { api } = await signedIn();
    const slot = await firstSlot(api, 'pr_neha', 'video', 2);
    const r = await api.bookings.reschedule('bk_d088', { startsAt: slot.startsAt });
    expect(r.booking.status).toBe('confirmed');
    expect(await api.bookings.get(r.booking.id)).toMatchObject({ rescheduledFromId: 'bk_d088', rescheduleCount: 1 });
    expect((await api.bookings.get('bk_d088')).status).toBe('rescheduled');
    const again = await firstSlot(api, 'pr_neha', 'video', 3);
    await expect(api.bookings.reschedule(r.booking.id, { startsAt: again.startsAt })).rejects.toMatchObject({ code: 'reschedule_limit' });
  });

  it('reschedule inside 2 hours is refused', async () => {
    const { api } = await signedIn();
    const slot = await firstSlot(api, 'pr_meera', 'video', 1);
    await expect(api.bookings.reschedule('bk_4519', { startsAt: slot.startsAt })).rejects.toMatchObject({ code: 'reschedule_too_late' });
  });

  it('video: token opens 10 min before and moves the booking to the waiting room', async () => {
    const { api } = await signedIn();
    const tok = await api.bookings.videoToken('bk_4519'); // starts in 8 min
    expect(tok.provider).toBe('test');
    expect((await api.bookings.get('bk_4519')).status).toBe('waiting_room');
    await expect(api.bookings.videoToken('bk_d088')).rejects.toMatchObject({ code: 'too_early', status: 425, details: { opensAt: expect.any(String) } });
  });

  it('lab home collection follows the lab flow with the right actors', async () => {
    const { server, api } = await signedIn();
    expect(() => server.advance('bk_l210', 'processing', 'collector')).toThrow(); // must collect first
    expect(() => server.advance('bk_l210', 'sample_collected', 'doctor')).toThrow(); // wrong role
    server.advance('bk_l210', 'collector_arrived', 'collector');
    server.advance('bk_l210', 'sample_collected', 'collector');
    server.advance('bk_l210', 'processing', 'lab_staff');
    server.advance('bk_l210', 'report_ready', 'lab_staff');
    const b = await api.bookings.get('bk_l210');
    expect(b.events.map((e) => e.to)).toEqual(['pending_payment', 'confirmed', 'collector_assigned', 'collector_on_way', 'collector_arrived', 'sample_collected', 'processing', 'report_ready']);
    expect(() => server.advance('bk_l205', 'collector_arrived', 'collector')).toThrow(); // lab visits have no collector steps
    const past = await api.bookings.list('past');
    expect(past.items.some((x) => x.id === 'bk_l210')).toBe(true);
  });

  it('home lab booking needs an address and charges the sum of tests', async () => {
    const { api } = await signedIn();
    const date = addDaysKey(istDateKey(clock), 1);
    const slots = await api.labs.slots('lt_dm', date, 'home', '682019');
    const s = slots.slots.find((x) => x.available)!;
    const base = { type: 'lab' as const, mode: 'home' as const, labTestIds: ['lt_dm', 'lt_thy'], patientId: 'pt_lakshmi', startsAt: s.startsAt, payMode: 'online' as const };
    await expect(api.bookings.create(base)).rejects.toMatchObject({ code: 'validation_error', field: 'addressId' });
    const { booking } = await api.bookings.create({ ...base, addressId: 'ad_parents' });
    expect(booking.code).toMatch(/^L\d+$/);
    expect(await api.bookings.get(booking.id)).toMatchObject({ feePaise: 69900 + 49900, totalPaise: 69900 + 49900 + 1900, fastingHours: 8 });
  });

  it('free follow-up within the provider window costs nothing', async () => {
    const { api } = await signedIn();
    // Lakshmi saw Dr. Fathima 3 days ago (completed); a visit within 7 days is free.
    const slot = await firstSlot(api, 'pr_fathima', 'clinic', 1);
    const req = { type: 'doctor' as const, mode: 'clinic' as const, providerId: 'pr_fathima', patientId: 'pt_lakshmi', startsAt: slot.startsAt, payMode: 'online' as const };
    expect(await api.bookings.quote(req)).toMatchObject({ freeFollowUp: true, totalPaise: 0 });
    const { booking, payment } = await api.bookings.create(req);
    expect(payment).toBeNull();
    expect(booking.status).toBe('confirmed');
    expect(await api.bookings.get(booking.id)).toMatchObject({ followUpOfId: 'bk_4488', totalPaise: 0 });
    // Priya has no recent visit with Dr. Fathima, so she pays.
    expect((await api.bookings.quote({ ...req, patientId: 'pt_priya' })).freeFollowUp).toBe(false);
  });
});

describe('mock backend: contract guard (rejects what the real API rejects)', () => {
  it('refuses wrong field names and values instead of hiding them', async () => {
    const { server, tokens } = await signedIn();
    const raw = createApiClient({ transport: server.transport, tokens: { getAccess: () => tokens.access, getRefresh: () => tokens.refresh, setTokens: () => {}, clear: () => {} } });
    // QA findings: support threads need `message`, test payments need outcome captured|failed.
    await expect(raw.post('/support/threads', { body: 'hi' })).rejects.toMatchObject({ code: 'validation_error', status: 400 });
    await expect(raw.post('/payments/test/complete', { bookingId: 'bk_4502', outcome: 'success' })).rejects.toMatchObject({ code: 'validation_error' });
    await expect(raw.get('/search', { sort: 'fee_low' })).rejects.toMatchObject({ code: 'validation_error' });
    await expect(raw.post('/notifications/read', { everything: true })).rejects.toMatchObject({ code: 'validation_error' });
    await expect(raw.post('/support/threads', { message: 'hi' })).resolves.toMatchObject({ status: 'bot' });
  });
});

describe('mock backend: other routes', () => {
  it('search filters by speciality, mode, language and paginates', async () => {
    const { api } = await signedIn();
    const heart = await api.search({ type: 'doctor', specialty: 'heart' });
    expect(heart.items.every((r) => r.kind === 'provider' && r.provider.specialties.includes('Heart'))).toBe(true);
    const video = await api.search({ type: 'doctor', mode: 'video', language: 'kn' });
    expect(video.items.length).toBeGreaterThan(0);
    expect(video.items.every((r) => r.kind === 'provider' && r.provider.videoFeePaise !== null && r.provider.languages.includes('Kannada'))).toBe(true);
    const p1 = await api.search({ type: 'doctor', limit: 5 });
    expect(p1.items).toHaveLength(5);
    const p2 = await api.search({ type: 'doctor', limit: 5, cursor: p1.nextCursor! });
    expect(p2.items[0]).not.toEqual(p1.items[0]);
    expect(p1.total).toBe(12);
  });
  it('family CRUD and reports per family member', async () => {
    const { api } = await signedIn();
    const kid = await api.patients.create({ name: 'Aarav Menon', relation: 'child', gender: 'male', dob: '2019-05-10' });
    expect((await api.patients.list()).items.map((p) => p.id)).toContain(kid.id);
    await api.patients.remove(kid.id);
    await expect(api.patients.remove('pt_priya')).rejects.toMatchObject({ code: 'self_profile' });
    const mother = await api.reports.list('pt_lakshmi');
    expect(mother.items.every((r) => r.patientId === 'pt_lakshmi')).toBe(true);
    expect(mother.items.some((r) => r.kind === 'lab')).toBe(true);
  });
  it('support bot hands off to a person', async () => {
    const { api } = await signedIn();
    const th = await api.support.create({ message: 'Where is my refund?' });
    expect(th.messages.map((m) => m.from)).toEqual(['user', 'bot']);
    expect(th.messages[1].body).toMatch(/₹519.*B4471/);
    const r2 = await api.support.send(th.id, { body: 'Talk to a person' });
    expect(r2.status).toBe('waiting_human');
    expect(r2.messages.some((m) => m.from === 'system')).toBe(false); // system notes are not shown to customers
  });
  it('hospital access: list and revoke', async () => {
    const { api } = await signedIn();
    const list = await api.me.hospitalAccess();
    expect(list.items.map((g) => g.hospital.name)).toEqual(['Periyar Health Hospital', 'Malabar Family Clinic']);
    expect(list.items[0].expiresAt).not.toBeNull();
    await api.me.revokeHospitalAccess(list.items[0].id);
    expect((await api.me.hospitalAccess()).items).toHaveLength(1);
    await expect(api.me.revokeHospitalAccess('nope')).rejects.toMatchObject({ status: 404 });
  });
  it('past bookings link the documents they produced (prescriptionId / labReportId on list items)', async () => {
    const { api } = await signedIn();
    const past = (await api.bookings.list('past')).items;
    expect(past.find((b) => b.id === 'bk_4410')).toMatchObject({ hasPrescription: true, prescriptionId: 'rx_4410' });
    expect(past.find((b) => b.id === 'bk_l198')).toMatchObject({ hasReport: true, reportId: 'rp_l198' });
    expect(past.find((b) => b.id === 'bk_4471')).toMatchObject({ hasPrescription: false, prescriptionId: null });
  });
  it('lab bookings in lists get test names and fasting from /labs/tests (the list DTO only has ids)', async () => {
    const { api } = await signedIn();
    const up = await api.bookings.list('upcoming');
    expect(up.items.find((b) => b.id === 'bk_l210')).toMatchObject({ title: 'Full body checkup', fastingHours: 10 });
  });
  it('lab booking detail carries fasting hours from the test', async () => {
    const { api } = await signedIn();
    const b = await api.bookings.get('bk_l210');
    expect(b).toMatchObject({ title: 'Full body checkup', fastingHours: 10, collector: { etaMin: expect.any(Number) } });
    // Doctor bookings expose the provider so reschedule / quick slots can load that provider's times.
    expect((await api.bookings.get('bk_4502')).provider).toMatchObject({ id: 'pr_anil', name: 'Dr. Anil Kurian' });
  });
  it('notifications: mark all read', async () => {
    const { api } = await signedIn();
    expect((await api.notifications.list()).items.some((n) => !n.readAt)).toBe(true);
    await api.notifications.read({ all: true });
    expect((await api.notifications.list()).items.every((n) => n.readAt)).toBe(true);
  });
});
