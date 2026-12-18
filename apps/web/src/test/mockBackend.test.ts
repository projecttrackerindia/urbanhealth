import { describe, expect, it } from 'vitest';
import { canTransition } from '@uh/shared';
import { auth, catalog, desk, doctor, hospital, lab } from '@/api/endpoints';
import { ApiError } from '@/api/http';
import { mockDb } from '@/mock/server';
import { istToUtc, shiftYmd, todayYmd } from '@/lib/format';
import { signInAs } from './utils';

const fail = async (p: Promise<unknown>): Promise<ApiError> => { try { await p; } catch (e) { return e as ApiError; } throw new Error('expected failure'); };
const find = (pred: (b: ReturnType<typeof mockDb>['bookings'][number]) => boolean) => mockDb().bookings.find(pred)!;

describe('mock backend: OTP sign-in (§3)', () => {
  it('locks after 5 wrong codes and enforces the 30 s resend gap', async () => {
    const ch = await auth.sendOtp('desk@lakeshore.in', 'email');
    expect((await fail(auth.sendOtp('desk@lakeshore.in', 'email'))).code).toBe('resend_too_soon');
    for (let i = 0; i < 4; i++) expect((await fail(auth.verifyOtp(ch.challengeId, '000000'))).code).toBe('invalid_code');
    expect((await fail(auth.verifyOtp(ch.challengeId, '000000'))).code).toBe('invalid_code'); // 0 tries left
    expect((await fail(auth.verifyOtp(ch.challengeId, '123456'))).code).toBe('too_many_attempts');
  });
  it('rejects unknown and disabled staff, and reports a failed WhatsApp channel', async () => {
    expect((await fail(auth.sendOtp('nobody@x.in', 'email'))).status).toBe(404);
    expect((await fail(auth.sendOtp('olddesk@lakeshore.in', 'email'))).code).toBe('account_disabled');
    expect((await fail(auth.sendOtp('+919811000005', 'whatsapp'))).code).toBe('channel_failed');
  });
});

describe('mock backend: state machine (§5)', () => {
  it('front desk check-in records pay-at-clinic collection (paidAtClinic) and returns the wire booking', async () => {
    await signInAs('desk@lakeshore.in');
    const [b, b2] = mockDb().bookings.filter((x) => x.hospitalId === 'h_lakeshore' && x.payMode === 'at_clinic' && x.status === 'confirmed' && !x.paid && x.totalPaise > 0);
    const r = await desk.checkIn(b!.id, true);
    expect(r.status).toBe('checked_in');
    expect(r.paid).toBe(true);
    expect(mockDb().payments.some((p) => p.bookingId === b!.id && p.status === 'captured')).toBe(true);
    expect((await desk.checkIn(b2!.id)).paid).toBe(false); // checked in, still to collect
    expect(mockDb().events.filter((e) => e.bookingId === b!.id).at(-1)).toMatchObject({ from: 'confirmed', to: 'checked_in', actorRole: 'front_desk' });
  });

  it('follows the clinic flow and refuses moves the shared table forbids', async () => {
    await signInAs('desk@lakeshore.in');
    const b = find((x) => x.providerId === 'pr_1' && x.status === 'checked_in');
    expect(canTransition('doctor', 'clinic', 'checked_in', 'completed', 'front_desk').ok).toBe(false);
    await signInAs('anil@lakeshore.in');
    expect((await fail(doctor.complete(b.id))).code).toBe('invalid_transition'); // must start first
    expect((await doctor.start(b.id)).status).toBe('with_doctor');
    await doctor.prescription(b.id, { diagnosis: 'Viral fever', medicines: [{ name: 'Paracetamol 650', dose: '1 tab', frequency: '1-0-1', days: 3 }], advice: '', tests: [] });
    expect((await doctor.complete(b.id)).status).toBe('completed');
    expect((await fail(doctor.complete(b.id))).code).toBe('invalid_transition'); // terminal
  });

  it('a no-show from front desk is final', async () => {
    await signInAs('desk@lakeshore.in');
    const b = find((x) => x.hospitalId === 'h_lakeshore' && x.mode === 'clinic' && x.status === 'confirmed');
    expect((await desk.noShow(b.id)).status).toBe('no_show');
    expect((await fail(desk.checkIn(b.id, true))).code).toBe('invalid_transition');
  });

  it('lab home collection: staff assigns, collector moves, staff uploads report', async () => {
    await signInAs('lab@lakeshore.in');
    const b = find((x) => x.type === 'lab' && x.mode === 'home' && x.status === 'confirmed');
    const a = await lab.assign(b.id, 'u_coll1');
    expect(a.status).toBe('collector_assigned');
    expect((await fail(lab.status(b.id, 'processing'))).code).toBe('invalid_transition');
    await signInAs('collector@lakeshore.in');
    expect((await lab.status(b.id, 'collector_on_way')).status).toBe('collector_on_way');
    expect((await lab.status(b.id, 'sample_collected')).status).toBe('sample_collected');
    expect((await fail(lab.status(b.id, 'processing'))).code).toBe('forbidden'); // only lab staff processes
    await signInAs('lab@lakeshore.in');
    expect((await fail(lab.status(b.id, 'report_ready'))).code).toBe('upload_report');
    const file = new File(['%PDF-1.4'], 'report.pdf', { type: 'application/pdf' });
    const rep = await lab.uploadReport(b.id, file, { inRange: 18, flagged: [{ name: 'TSH', value: '6.2', range: '0.4–4.0' }] });
    expect(rep.booking.status).toBe('report_ready');
    expect(mockDb().reports.find((r) => r.bookingId === b.id)!.summary.flagged).toHaveLength(1);
    expect(mockDb().bookings.find((x) => x.id === b.id)!.status).toBe('report_ready');
  });

  it('collectors cannot touch visits assigned to someone else', async () => {
    await signInAs('lab@lakeshore.in');
    const b = find((x) => x.type === 'lab' && x.mode === 'home' && x.status === 'confirmed');
    await lab.assign(b.id, 'u_coll2');
    await signInAs('collector@lakeshore.in');
    expect((await fail(lab.status(b.id, 'collector_on_way'))).status).toBe(403);
  });

  it('leave with apply cancels as clinic, refunds in full, and 409s without apply', async () => {
    await signInAs('admin@lakeshore.in');
    const day = shiftYmd(todayYmd(), 2);
    const v = { from: istToUtc(day, '00:00'), to: istToUtc(day, '23:59'), reason: 'Family function' };
    const e = await fail(hospital.addLeave('pr_1', v));
    expect(e.status).toBe(409);
    const affected = (e.details as { bookings: { id: string }[] }).bookings;
    expect(affected.length).toBeGreaterThan(0);
    const r = await hospital.addLeave('pr_1', v, true);
    expect(r.cancelled).toBe(affected.length);
    for (const a of affected) {
      const b = mockDb().bookings.find((x) => x.id === a.id)!;
      expect(b.status).toBe('cancelled_by_clinic');
      expect(mockDb().refunds.find((x) => x.bookingId === b.id)!.amountPaise).toBe(b.totalPaise);
    }
  });

  it('walk-in for a new number creates the customer and books the slot', async () => {
    await signInAs('desk@lakeshore.in');
    expect(await desk.findPatients('9000000001')).toMatchObject({ exists: false, patients: [] });
    const day = shiftYmd(todayYmd(), 1);
    const slot = (await catalog.slots('pr_2', day, 'clinic'))[0]!;
    const r = await desk.walkIn({ phone: '9000000001', name: 'New Walkin', providerId: 'pr_2', startsAt: slot.startsAt });
    expect(r.customerCreated).toBe(true);
    expect(r.booking).toMatchObject({ status: 'confirmed', payMode: 'at_clinic', mode: 'clinic' });
    expect((await fail(desk.walkIn({ phone: '9000000001', name: 'New Walkin', providerId: 'pr_2', startsAt: slot.startsAt }))).code).toBe('slot_full');
  });
});

describe('mock backend: hospital admin API additions', () => {
  it('save-for-later drafts are kept per step and never keep bank numbers', async () => {
    await signInAs('admin@fortwellness.in');
    const st = await hospital.saveDraft(5, { gstin: '32AAAFF1234K1Z9', bank: { accountHolder: 'X Y', accountNumber: '50100123456789', ifsc: 'HDFC0001234' } });
    expect(st.drafts[5]).toEqual({ gstin: '32AAAFF1234K1Z9' });
    expect(JSON.stringify(await hospital.onboarding())).not.toContain('50100123456789');
    const done = await hospital.saveStep(5, { gstin: '32AAAFF1234K1Z9', pan: 'AAAFF1234K', bank: { accountHolder: 'X Y', accountNumber: '50100123456789', ifsc: 'hdfc0001234' } });
    expect(done.drafts[5]).toBeUndefined();
    expect(done.hospital).toMatchObject({ bankLinked: true, bankLast4: '6789' });
  });
  it('leave list marks started leave, which cannot be removed', async () => {
    await signInAs('admin@lakeshore.in');
    const [l] = await hospital.leaves('pr_4');
    expect(l!.started).toBe(true);
    expect((await fail(hospital.deleteLeave('pr_4', l!.id))).code).toBe('leave_started');
  });
  it('filters providers by status and bookings by doctor server-side', async () => {
    await signInAs('admin@lakeshore.in');
    expect((await hospital.providers({ status: 'on_leave' })).items.map((p) => p.id)).toEqual(['pr_4']);
    const r = await hospital.bookings({ providerId: 'pr_2', limit: 100 });
    expect(r.items.length).toBeGreaterThan(0);
    expect(r.items.every((b) => b.providerId === 'pr_2')).toBe(true);
  });
  it('check-in records the payment method', async () => {
    await signInAs('desk@lakeshore.in');
    const b = mockDb().bookings.find((x) => x.hospitalId === 'h_lakeshore' && x.payMode === 'at_clinic' && x.status === 'confirmed' && !x.paid && x.totalPaise > 0)!;
    await desk.checkIn(b.id, true, 'card');
    expect(mockDb().payments.find((p) => p.bookingId === b.id)!.method).toBe('card');
  });
  it('collector can mark arrival before collecting', async () => {
    const b = mockDb().bookings.find((x) => x.type === 'lab' && x.status === 'collector_on_way')!;
    await signInAs(b.collectorUserId === 'u_coll2' ? 'collector2@lakeshore.in' : 'collector@lakeshore.in');
    expect((await lab.status(b.id, 'collector_arrived')).status).toBe('collector_arrived');
    expect((await lab.status(b.id, 'sample_collected')).status).toBe('sample_collected');
  });
});

describe('mock backend: desk calendar / patients / billing', () => {
  it('calendar returns bookings in the range, scoped to the hospital', async () => {
    await signInAs('desk@lakeshore.in');
    const t = todayYmd();
    const r = await desk.calendar({ from: t, to: shiftYmd(t, 6), providerId: 'pr_1' });
    expect(r.bookings.length).toBeGreaterThan(5);
    expect(r.bookings.every((b) => b.providerId === 'pr_1')).toBe(true);
    expect(r.schedules[0]!.blocks.length).toBeGreaterThan(0);
    expect((await fail(desk.calendar({ from: t, to: t, providerId: 'pr_7' }))).code).toBe('out_of_scope');
  });
  it('recent patients are only people who booked here, searchable', async () => {
    await signInAs('desk@lakeshore.in');
    const all = await desk.recentPatients();
    expect(all.some((p) => p.name === 'Neha Varma')).toBe(false); // never visited Lakeshore
    const r = await desk.recentPatients('arun');
    expect(r.map((p) => p.name)).toContain('Arun Kumar');
  });
  it('billing totals add up by method and pending', async () => {
    await signInAs('desk@lakeshore.in');
    const b = await desk.billing(todayYmd());
    const t = b.totals;
    expect(t.cashPaise + t.upiPaise + t.cardPaise).toBe(t.collectedPaise);
    expect(t.pendingPaise).toBe(b.items.filter((i) => i.payMode === 'at_clinic' && !i.paid && i.status !== 'no_show').reduce((a, i) => a + i.totalPaise, 0));
    expect(t.pendingPaise).toBeGreaterThan(0);
  });
});

describe('mock backend: extra token', () => {
  it('books an extra token today when the doctor is full, without a slot', async () => {
    await signInAs('desk@lakeshore.in');
    const before = mockDb().bookings.filter((b) => b.providerId === 'pr_1' && b.tokenNo).map((b) => b.tokenNo!);
    const r = await desk.walkIn({ phone: '9000000002', name: 'Extra Patient', providerId: 'pr_1', extraToken: true });
    expect(r.booking.status).toBe('confirmed');
    expect(r.booking.tokenNo).toBeGreaterThan(Math.max(0, ...before.filter(Boolean)) - 1);
    expect((await fail(desk.walkIn({ phone: '9000000003', name: 'X', providerId: 'pr_1', extraToken: true, startsAt: new Date().toISOString() }))).field).toBe('extraToken');
  });
});

describe('mock backend: walk-in privacy (consent)', () => {
  const tomorrowSlot = async () => (await catalog.slots('pr_2', shiftYmd(todayYmd(), 1), 'clinic'))[0]!.startsAt;
  it('masks an account with no visits here and hides its family', async () => {
    await signInAs('desk@lakeshore.in');
    const r = await desk.findPatients('9900011109'); // Neha Varma: never visited Lakeshore
    expect(r).toMatchObject({ exists: true, consent: false, maskedName: 'N*** V***', customerName: null, patients: [], hiddenFamilyMembers: 3 });
  });
  it('shows only family members who booked here, and needs consent for anyone else', async () => {
    await signInAs('desk@lakeshore.in');
    const r = await desk.findPatients('+91 99000 11101'); // Arun Kumar
    expect(r.customerName).toBe('Arun Kumar');
    expect(r.patients.map((p) => p.name)).not.toContain('Rohan Kumar');
    expect(r.hiddenFamilyMembers).toBe(1);
    const startsAt = await tomorrowSlot();
    expect((await fail(desk.walkIn({ phone: '9900011101', name: 'Rohan Kumar', providerId: 'pr_2', startsAt }))).code).toBe('consent_required');
    // a listed member can be booked without consent
    const listed = r.patients[0]!;
    expect((await desk.walkIn({ phone: '9900011101', name: listed.name, patientId: listed.id, providerId: 'pr_2', startsAt })).booking.patient.id).toBe(listed.id);
  });
  it('consent code unlocks the full family list and the booking', async () => {
    await signInAs('desk@lakeshore.in');
    const ch = await desk.requestConsent('9900011109');
    expect(ch.channel).toBe('whatsapp');
    expect((await fail(desk.requestConsent('9900011109'))).code).toBe('resend_too_soon');
    expect((await fail(desk.verifyConsent(ch.challengeId, '000000'))).code).toBe('invalid_code');
    // a sign-in challenge cannot be used as a consent code (and vice versa)
    expect((await fail(auth.verifyOtp(ch.challengeId, '123456'))).code).toBe('invalid_challenge');
    const r = await desk.verifyConsent(ch.challengeId, '123456');
    expect(r).toMatchObject({ consent: true, customerName: 'Neha Varma' });
    expect(r.patients.map((p) => p.name).sort()).toEqual(['Isha Varma', 'Neha Varma', 'Ravi Varma']);
    const b = await desk.walkIn({ phone: '9900011109', name: 'Isha Varma', patientId: r.patients.find((p) => p.name === 'Isha Varma')!.id, providerId: 'pr_2', startsAt: await tomorrowSlot() });
    expect(b.customerCreated).toBe(false);
    expect((await desk.findPatients('9900011109')).consent).toBe(true);
  });
  it('consent is per hospital', async () => {
    await signInAs('desk@lakeshore.in');
    const ch = await desk.requestConsent('9900011109');
    await desk.verifyConsent(ch.challengeId, '123456');
    await signInAs('desk@indirafamily.in');
    expect((await desk.findPatients('9900011109')).consent).toBe(false);
  });
});

describe('mock backend: hospital scope (§2)', () => {
  it('a hospital user never sees another hospital', async () => {
    await signInAs('admin@indirafamily.in');
    const other = find((x) => x.hospitalId === 'h_lakeshore');
    expect((await hospital.bookings({ q: other.code })).items).toHaveLength(0);
    expect((await fail(hospital.schedule('pr_1'))).code).toBe('out_of_scope');
    expect((await fail(hospital.updateProvider('pr_1', { name: 'Hacked' }))).code).toBe('out_of_scope');
    await signInAs('desk@indirafamily.in');
    expect((await fail(desk.checkIn(other.id))).code).toBe('out_of_scope');
  });
  it('role checks: front desk cannot edit doctors', async () => {
    await signInAs('desk@lakeshore.in');
    expect((await fail(hospital.updateProvider('pr_1', { name: 'X' }))).status).toBe(403);
  });
  it('doctor history needs a share grant', async () => {
    await signInAs('anil@lakeshore.in');
    const withGrant = mockDb().grants.find((g) => g.providerId === 'pr_1')!;
    expect((await doctor.history(withGrant.patientId)).patient.id).toBe(withGrant.patientId);
    // consent switched off by the patient → history is refused
    mockDb().grants.splice(mockDb().grants.indexOf(withGrant), 1);
    expect((await fail(doctor.history(withGrant.patientId))).code).toBe('no_share_grant');
  });
});
