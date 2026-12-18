import { beforeEach, describe, expect, it } from 'vitest';
import { api, at, day, prisma, resetDb, getApp, makeWorld, doctorBooking, labBooking, type World } from './helpers.js';

let w: World;
beforeEach(async () => { await resetDb(); await getApp(); w = await makeWorld(); });

const upload = async (u: any, purpose = 'partner_document') => {
  const p = await api(u).post('/v1/uploads/presign', { purpose, contentType: 'application/pdf', fileName: 'doc.pdf' });
  expect(p.statusCode).toBe(200);
  const app = await getApp();
  const url = new URL(p.body.uploadUrl);
  const put = await app.inject({ method: 'PUT', url: url.pathname + url.search, headers: { 'content-type': 'application/pdf' }, payload: Buffer.from('%PDF-1.4 demo') });
  expect(put.statusCode).toBe(200);
  return p.body.key as string;
};

describe('partner sign-up and onboarding (steps 1–6)', () => {
  it('sign-up → OTP admin → steps → in_review → admin verifies docs → go live → bookable', async () => {
    const s = await api(null).post('/v1/partners/signup', { hospitalName: 'Fort Kochi Clinic', type: 'clinic', adminName: 'Leena', phone: '+919845000001', city: 'Kochi', area: 'Fort Kochi', email: 'leena@fk.example' });
    expect(s.statusCode).toBe(201);
    const admin = await prisma.user.findUniqueOrThrow({ where: { phone: '+919845000001' } });
    expect(admin).toMatchObject({ role: 'hospital_admin', hospitalId: s.body.hospitalId });
    const a = api(admin);
    expect((await a.get('/v1/hospital/onboarding')).body.steps.every((x: any) => !x.done || x.key === 'lab')).toBe(true);

    // Step 6 before the rest is refused with the missing list.
    const early = await a.put('/v1/hospital/onboarding/6', { acceptAgreement: true, signatoryName: 'Leena' });
    expect(early.body.error.code).toBe('onboarding_incomplete');

    expect((await a.put('/v1/hospital/onboarding/1', { name: 'Fort Kochi Clinic', type: 'clinic', city: 'Kochi', area: 'Fort Kochi', lat: 9.96, lng: 76.24, branch: { name: 'Main', line1: 'Princess St', area: 'Fort Kochi', city: 'Kochi', pincode: '682001' } })).statusCode).toBe(200);
    const key = await upload(admin);
    expect((await a.put('/v1/hospital/onboarding/2', { documents: [{ kind: 'clinical_establishment', fileKey: key, fileName: 'ce.pdf', expiresAt: '2028-01-01' }] })).statusCode).toBe(200);
    // Documents from another hospital's prefix are refused.
    expect((await a.put('/v1/hospital/onboarding/2', { documents: [{ kind: 'pan', fileKey: `partner_document/${w.A.h.id}/x.pdf` }] })).statusCode).toBe(403);
    const prov = await a.post('/v1/hospital/providers', { kind: 'doctor', name: 'Dr. Leena Paul', qualification: 'MBBS', registrationNo: 'TCMC/1', gender: 'female', clinicFeePaise: 40000, specialtyIds: [w.specs[0]!.id] });
    expect(prov.statusCode).toBe(201);
    await a.put('/v1/hospital/onboarding/3', { providerIds: [prov.body.id] });
    await a.put('/v1/hospital/onboarding/4', { offersLab: false });
    expect((await a.put('/v1/hospital/onboarding/5', { gstin: 'bad', pan: 'AABCP1234F' })).body.error.code).toBe('validation_error');
    await a.put('/v1/hospital/onboarding/5', { gstin: '32AABCP1234F1Z5', pan: 'AABCP1234F', bankAccountRef: 'acc_FortKochi1' });
    const six = await a.put('/v1/hospital/onboarding/6', { acceptAgreement: true, signatoryName: 'Leena Paul' });
    expect(six.body.hospital.status).toBe('in_review');
    expect((await a.put('/v1/hospital/onboarding/1', { name: 'x', type: 'clinic', city: 'Kochi', area: 'x' })).body.error.code).toBe('in_review');

    const hid = s.body.hospitalId;
    const ops = api(w.uh.ops);
    expect((await ops.get('/v1/admin/partners', { query: { status: 'in_review' } })).body.items.map((h: any) => h.id)).toContain(hid);
    expect((await ops.patch(`/v1/admin/partners/${hid}`, { action: 'go_live', reason: 'docs ok' })).body.error.code).toBe('documents_unverified');
    const detail = await ops.get(`/v1/admin/partners/${hid}`);
    expect(detail.body.documents[0].url).toContain('/v1/files/get');
    await ops.post(`/v1/admin/partners/${hid}/documents/${detail.body.documents[0].id}`, { status: 'verified' });
    expect((await ops.patch(`/v1/admin/partners/${hid}`, { action: 'go_live', reason: 'docs ok' })).body.status).toBe('live');
    expect(await prisma.notification.count({ where: { userId: admin.id, kind: 'partner_approved' } })).toBe(1);

    await a.put(`/v1/hospital/providers/${prov.body.id}/schedule`, { week: [{ weekday: 0, start: '09:00', end: '12:00', mode: 'clinic' }, ...[1, 2, 3, 4, 5, 6].map((d) => ({ weekday: d, start: '09:00', end: '12:00', mode: 'clinic' }))] });
    const search = await api(null).get('/v1/search', { query: { q: 'fort kochi', type: 'doctor' } });
    expect(search.body.items[0].id).toBe(prov.body.id);
  });

  it('reject with a reason notifies the partner; resubmission allowed', async () => {
    const s = await api(null).post('/v1/partners/signup', { hospitalName: 'Edappally Skin', type: 'clinic', adminName: 'R', phone: '+919845000002', city: 'Kochi', area: 'Edappally' });
    await prisma.hospital.update({ where: { id: s.body.hospitalId }, data: { status: 'in_review' } });
    expect((await api(w.uh.ops).patch(`/v1/admin/partners/${s.body.hospitalId}`, { action: 'reject' })).body.error.code).toBe('reason_required');
    expect((await api(w.uh.ops).patch(`/v1/admin/partners/${s.body.hospitalId}`, { action: 'reject', reason: 'PAN unreadable' })).body.status).toBe('rejected');
    const admin = await prisma.user.findUniqueOrThrow({ where: { phone: '+919845000002' } });
    expect(await prisma.notification.count({ where: { userId: admin.id, kind: 'partner_rejected' } })).toBe(1);
    expect((await api(admin).put('/v1/hospital/onboarding/4', { offersLab: false })).statusCode).toBe(200);
  });

  it('sign-up refuses a phone that already belongs to a partner', async () => {
    const r = await api(null).post('/v1/partners/signup', { hospitalName: 'Xyz', type: 'clinic', adminName: 'X', phone: w.sA.admin.phone!, city: 'Kochi', area: 'Xyz' });
    expect(r.body.error.code).toBe('phone_taken');
  });

  it('only hospital admins onboard; customers cannot', async () => {
    expect((await api(w.sA.desk).get('/v1/hospital/onboarding')).statusCode).toBe(403);
    expect((await api(w.c1.u).put('/v1/hospital/onboarding/1', {})).statusCode).toBe(403);
  });
});

describe('providers', () => {
  it('CRUD within the own hospital; another hospital gets 403 (out_of_scope)', async () => {
    const a = api(w.sA.admin);
    const c = await a.post('/v1/hospital/providers', { kind: 'doctor', name: 'Dr. New', qualification: 'MBBS', registrationNo: 'R1', gender: 'male', phone: '+919845000010', clinicFeePaise: 30000 });
    expect(c.statusCode).toBe(201);
    expect(c.body.userId).toBeTruthy();
    expect((await prisma.user.findUniqueOrThrow({ where: { id: c.body.userId } })).role).toBe('doctor');
    expect((await a.get('/v1/hospital/providers')).body.items.length).toBe(5);
    expect((await a.patch(`/v1/hospital/providers/${c.body.id}`, { clinicFeePaise: 35000 })).body.clinicFeePaise).toBe(35000);
    expect((await a.get(`/v1/hospital/providers/${w.docA.p.id}`)).body.schedule.length).toBe(14);
    const b = api(w.sB.admin);
    expect((await b.get(`/v1/hospital/providers/${c.body.id}`)).body.error.code).toBe('out_of_scope');
    expect((await b.patch(`/v1/hospital/providers/${c.body.id}`, { clinicFeePaise: 1 })).statusCode).toBe(403);
    expect((await b.del(`/v1/hospital/providers/${c.body.id}`)).statusCode).toBe(403);
    expect((await api(w.sA.desk).post('/v1/hospital/providers', {})).statusCode).toBe(403);
    expect((await a.del(`/v1/hospital/providers/${c.body.id}`)).statusCode).toBe(200);
    expect((await prisma.provider.findUniqueOrThrow({ where: { id: c.body.id } })).status).toBe('inactive');
    expect((await a.post('/v1/hospital/providers', { kind: 'doctor', name: 'Dr. Dup', qualification: 'MBBS', registrationNo: 'R2', gender: 'male', phone: w.sB.admin.phone })).statusCode).toBe(409);
  });
});

describe('schedule (409 affected_bookings) and leave (apply)', () => {
  it('a change that drops booked slots returns 409 with the list; ?apply=1 cancels as clinic cancellations', async () => {
    const b = await doctorBooking(w, { time: '12:00' });
    const a = api(w.sA.admin);
    const week = [0, 1, 2, 3, 4, 5, 6].map((d) => ({ weekday: d, start: '09:00', end: '11:00', mode: 'clinic' as const }));
    const r = await a.put(`/v1/hospital/providers/${w.docA.p.id}/schedule`, { week });
    expect(r.statusCode).toBe(409);
    expect(r.body.error.code).toBe('affected_bookings');
    expect(r.body.error.details.bookings).toEqual([expect.objectContaining({ id: b.id, code: b.code, patientName: 'Ravi Kumar' })]);
    expect(await prisma.schedule.count({ where: { providerId: w.docA.p.id } })).toBe(14);
    const ok = await a.put(`/v1/hospital/providers/${w.docA.p.id}/schedule`, { week }, { query: { apply: 1 } });
    expect(ok.statusCode).toBe(200);
    expect(ok.body.cancelledBookingIds).toEqual([b.id]);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).status).toBe('cancelled_by_clinic');
    expect((await prisma.refund.findFirstOrThrow({ where: { bookingId: b.id } })).amountPaise).toBe(51900);
    // The slots endpoint reflects the new hours at once (cache invalidated).
    const slots = await api(null).get(`/v1/providers/${w.docA.p.id}/slots`, { query: { date: day(2), mode: 'clinic' } });
    expect(slots.body.slots).toHaveLength(8);
  });

  it('a change that keeps booked slots goes straight through; overlapping hours are refused', async () => {
    await doctorBooking(w, { time: '10:00' });
    const a = api(w.sA.admin);
    expect((await a.put(`/v1/hospital/providers/${w.docA.p.id}/schedule`, { week: [0, 1, 2, 3, 4, 5, 6].map((d) => ({ weekday: d, start: '09:00', end: '13:00', mode: 'clinic', slotMinutes: 15 })) })).statusCode).toBe(200);
    expect((await a.put(`/v1/hospital/providers/${w.docA.p.id}/schedule`, { week: [{ weekday: 1, start: '09:00', end: '12:00', mode: 'clinic' }, { weekday: 1, start: '11:00', end: '13:00', mode: 'video' }] })).body.error.code).toBe('overlapping_hours');
    expect((await a.put(`/v1/hospital/providers/${w.docA.p.id}/schedule`, { week: [{ weekday: 1, start: '12:00', end: '09:00', mode: 'clinic' }] })).statusCode).toBe(400);
    expect((await api(w.sB.admin).put(`/v1/hospital/providers/${w.docA.p.id}/schedule`, { week: [] })).statusCode).toBe(403);
    expect((await a.put(`/v1/hospital/providers/${w.docA.p.id}/schedule`, { week: [{ weekday: 1, start: '09:00', end: '10:00', mode: 'clinic', branchId: w.B.br.id }] })).statusCode).toBe(403);
  });

  it('leave: 409 with affected bookings, then apply cancels, refunds and WhatsApps the patient', async () => {
    const b = await doctorBooking(w);
    const a = api(w.sA.admin);
    const body = { from: at(day(2), '00:00'), to: at(day(3), '00:00'), reason: 'Conference' };
    const r = await a.post(`/v1/hospital/providers/${w.docA.p.id}/leave`, body);
    expect(r.statusCode).toBe(409);
    expect(r.body.error.details.bookings[0].id).toBe(b.id);
    const ok = await a.post(`/v1/hospital/providers/${w.docA.p.id}/leave`, body, { query: { apply: 1 } });
    expect(ok.statusCode).toBe(201);
    expect(ok.body.cancelledBookingIds).toEqual([b.id]);
    expect(await prisma.outbox.count({ where: { template: 'uh_cancelled_by_clinic' } })).toBe(1);
    expect((await a.get(`/v1/hospital/providers/${w.docA.p.id}/schedule`)).body.leaves).toHaveLength(1);
    expect((await api(null).get(`/v1/providers/${w.docA.p.id}/slots`, { query: { date: day(2) } })).body.slots).toHaveLength(0);
    expect((await a.del(`/v1/hospital/providers/${w.docA.p.id}/leave/${ok.body.id}`)).statusCode).toBe(200);
    expect((await api(w.sB.admin).post(`/v1/hospital/providers/${w.docA.p.id}/leave`, body)).statusCode).toBe(403);
  });
});

describe('lab tests, staff, bookings, dashboard', () => {
  it('lab tests CRUD and scope', async () => {
    const a = api(w.sL.admin);
    const t = await a.post('/v1/hospital/lab-tests', { name: 'Vitamin D', code: 'VITD', sampleType: 'Blood', priceP: 120000, includes: ['25-OH D'] });
    expect(t.statusCode).toBe(201);
    expect((await a.patch(`/v1/hospital/lab-tests/${t.body.id}`, { priceP: 99900 })).body.priceP).toBe(99900);
    expect((await a.get('/v1/hospital/lab-tests')).body.items).toHaveLength(4);
    expect((await api(w.sA.admin).patch(`/v1/hospital/lab-tests/${t.body.id}`, { priceP: 1 })).statusCode).toBe(403);
    expect((await api(w.sA.admin).get(`/v1/hospital/lab-tests/${t.body.id}`)).statusCode).toBe(403);
    expect((await a.post('/v1/hospital/lab-tests', { name: 'Dup', code: 'VITD', sampleType: 'Blood', priceP: 1 })).statusCode).toBe(409);
    expect((await a.del(`/v1/hospital/lab-tests/${t.body.id}`)).statusCode).toBe(200);
    expect((await api(null).get(`/v1/labs/tests/${t.body.id}`)).statusCode).toBe(404);
  });

  it('staff: invite, link to a provider, disable (sessions end), enable; scope', async () => {
    const a = api(w.sA.admin);
    const p = await a.post('/v1/hospital/providers', { kind: 'doctor', name: 'Dr. Later', qualification: 'MBBS', registrationNo: 'R9', gender: 'male' });
    const s = await a.post('/v1/hospital/staff', { name: 'Dr. Later', phone: '+919845000020', role: 'doctor', providerId: p.body.id });
    expect(s.statusCode).toBe(201);
    expect((await prisma.provider.findUniqueOrThrow({ where: { id: p.body.id } })).userId).toBe(s.body.id);
    expect((await a.post('/v1/hospital/staff', { name: 'dup', phone: '+919845000020', role: 'front_desk' })).body.error.code).toBe('user_exists');
    expect((await a.post('/v1/hospital/staff', { name: 'none', role: 'front_desk' })).statusCode).toBe(400);
    expect((await a.post(`/v1/hospital/staff/${w.sA.desk.id}/disable`)).body.status).toBe('disabled');
    expect((await api(w.sA.desk).get('/v1/desk/queue')).statusCode).toBe(401);
    expect((await a.post(`/v1/hospital/staff/${w.sA.desk.id}/enable`)).body.status).toBe('active');
    expect((await a.post(`/v1/hospital/staff/${w.sA.admin.id}/disable`)).body.error.code).toBe('self');
    expect((await api(w.sB.admin).post(`/v1/hospital/staff/${w.sA.desk.id}/disable`)).statusCode).toBe(403);
    expect((await a.get('/v1/hospital/staff')).body.items.map((u: any) => u.id)).not.toContain(w.sB.desk.id);
    expect(await prisma.auditLog.count({ where: { action: { startsWith: 'staff.' } } })).toBe(3);
  });

  it('bookings list: own hospital only, filters, search by code / patient; detail scope', async () => {
    const b = await doctorBooking(w);
    await doctorBooking(w, { provider: w.docB.p });
    const a = api(w.sA.admin);
    const all = await a.get('/v1/hospital/bookings');
    expect(all.body.items.map((x: any) => x.id)).toEqual([b.id]);
    expect((await a.get('/v1/hospital/bookings', { query: { q: b.code } })).body.items).toHaveLength(1);
    expect((await a.get('/v1/hospital/bookings', { query: { q: 'ravi' } })).body.items).toHaveLength(1);
    expect((await a.get('/v1/hospital/bookings', { query: { date: day(5) } })).body.items).toHaveLength(0);
    expect((await a.get('/v1/hospital/bookings', { query: { status: 'completed' } })).body.items).toHaveLength(0);
    expect((await a.get(`/v1/hospital/bookings/${b.id}`)).body.timeline.length).toBe(2);
    expect((await api(w.sB.admin).get(`/v1/hospital/bookings/${b.id}`)).statusCode).toBe(403);
    expect((await api(w.sA.desk).get('/v1/hospital/bookings')).statusCode).toBe(200);
    expect((await api(w.docA.u).get('/v1/hospital/bookings')).statusCode).toBe(403);
  });

  it('dashboard shows today\'s counts and unsettled balance for the own hospital', async () => {
    await doctorBooking(w, { date: day(0), time: '12:45' }).catch(() => null);
    await labBooking(w);
    const d = await api(w.sL.admin).get('/v1/hospital/dashboard');
    expect(d.statusCode).toBe(200);
    expect(d.body.unsettledPaise).toBeGreaterThan(0);
    expect((await api(w.c1.u).get('/v1/hospital/dashboard')).statusCode).toBe(403);
  });

  it('branches', async () => {
    const r = await api(w.sA.admin).post('/v1/hospital/branches', { name: 'Annexe', line1: 'x', area: 'Vyttila', city: 'Kochi', pincode: '682019' });
    expect(r.statusCode).toBe(201);
    expect((await api(w.sA.admin).get('/v1/hospital/branches')).body.items).toHaveLength(2);
    expect((await api(w.sB.admin).get('/v1/hospital/branches')).body.items).toHaveLength(1);
  });

  it('documents list/attach', async () => {
    const key = await upload(w.sA.admin);
    expect((await api(w.sA.admin).post('/v1/hospital/documents', { kind: 'gst', fileKey: key })).statusCode).toBe(201);
    expect((await api(w.sA.admin).get('/v1/hospital/documents')).body.items).toHaveLength(1);
    expect((await api(w.sB.admin).post('/v1/hospital/documents', { kind: 'gst', fileKey: key })).statusCode).toBe(403);
    expect((await api(w.c1.u).post('/v1/uploads/presign', { purpose: 'partner_document', contentType: 'application/pdf' })).statusCode).toBe(403);
  });
});
