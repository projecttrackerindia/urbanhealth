import { describe, expect, it } from 'vitest';
import { canTransition } from '@uh/shared';
import { auth, desk, doctor, hospital, lab } from '@/api/endpoints';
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
    expect((await fail(auth.verifyOtp(ch.challengeId, '000000'))).code).toBe('locked');
    expect((await fail(auth.verifyOtp(ch.challengeId, '123456'))).code).toBe('locked');
  });
  it('rejects unknown and disabled staff, and reports a failed WhatsApp channel', async () => {
    expect((await fail(auth.sendOtp('nobody@x.in', 'email'))).status).toBe(404);
    expect((await fail(auth.sendOtp('olddesk@lakeshore.in', 'email'))).code).toBe('account_disabled');
    expect((await fail(auth.sendOtp('+919811000005', 'whatsapp'))).code).toBe('channel_failed');
  });
});

describe('mock backend: state machine (§5)', () => {
  it('front desk check-in of a pay-at-clinic booking requires collecting the fee', async () => {
    await signInAs('desk@lakeshore.in');
    const b = find((x) => x.hospitalId === 'h_lakeshore' && x.payMode === 'at_clinic' && x.status === 'confirmed' && !x.paid && x.totalPaise > 0);
    expect((await fail(desk.checkIn(b.id))).code).toBe('payment_required');
    const r = await desk.checkIn(b.id, { amountPaise: b.totalPaise, method: 'upi' });
    expect(r.status).toBe('checked_in');
    expect(r.paid).toBe(true);
    expect(mockDb().payments.some((p) => p.bookingId === b.id && p.method === 'upi' && p.status === 'captured')).toBe(true);
    expect(mockDb().events.filter((e) => e.bookingId === b.id).at(-1)).toMatchObject({ from: 'confirmed', to: 'checked_in', actorRole: 'front_desk' });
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
    expect((await fail(desk.checkIn(b.id, { amountPaise: b.totalPaise, method: 'cash' }))).status).toBeGreaterThanOrEqual(400);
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
    await lab.status(b.id, 'processing');
    const file = new File(['%PDF-1.4'], 'report.pdf', { type: 'application/pdf' });
    const rep = await lab.uploadReport(b.id, file, { inRange: 18, flagged: [{ name: 'TSH', value: '6.2', range: '0.4–4.0' }] });
    expect(rep.summary.flagged).toHaveLength(1);
    expect(mockDb().bookings.find((x) => x.id === b.id)!.status).toBe('report_ready');
  });

  it('collectors cannot touch visits assigned to someone else', async () => {
    await signInAs('lab@lakeshore.in');
    const b = find((x) => x.type === 'lab' && x.mode === 'home' && x.status === 'confirmed');
    await lab.assign(b.id, 'u_coll2');
    await signInAs('collector@lakeshore.in');
    expect((await fail(lab.status(b.id, 'collector_on_way'))).status).toBe(404);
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

  it('walk-in creates the customer and books a free slot', async () => {
    await signInAs('desk@lakeshore.in');
    expect((await fail(desk.findPatients('9000000001'))).status).toBe(404);
    const day = shiftYmd(todayYmd(), 1);
    const slot = (await (await import('@/api/endpoints')).catalog.slots('pr_2', day, 'clinic'))[0]!;
    const b = await desk.walkIn({ phone: '9000000001', name: 'New Walkin', providerId: 'pr_2', startsAt: slot.startsAt });
    expect(b).toMatchObject({ status: 'confirmed', payMode: 'at_clinic', mode: 'clinic' });
    expect((await desk.findPatients('9000000001'))[0]!.name).toBe('New Walkin');
    expect((await fail(desk.walkIn({ phone: '9000000001', name: 'Again', providerId: 'pr_2', startsAt: slot.startsAt }))).code).toBe('slot_taken');
  });
});

describe('mock backend: hospital scope (§2)', () => {
  it('a hospital user never sees another hospital', async () => {
    await signInAs('admin@indirafamily.in');
    const other = find((x) => x.hospitalId === 'h_lakeshore');
    expect((await hospital.bookings({ q: other.code })).items).toHaveLength(0);
    expect((await fail(hospital.schedule('pr_1'))).status).toBe(404);
    expect((await fail(hospital.updateProvider('pr_1', { name: 'Hacked' }))).status).toBe(404);
    await signInAs('desk@indirafamily.in');
    expect((await fail(desk.checkIn(other.id))).status).toBe(404);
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
    expect((await fail(doctor.history(withGrant.patientId))).code).toBe('no_consent');
  });
});
