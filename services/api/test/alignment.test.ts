/** Endpoints and shapes the web, mobile and admin lanes rely on (lead's integration list). */
import { beforeEach, describe, expect, it } from 'vitest';
import { api, clock, prisma, resetDb, getApp, makeWorld, doctorBooking, labBooking, tokenFor, type World } from './helpers.js';
import { previousWeek, financialYear } from '../src/services/settlements.js';

let w: World;
beforeEach(async () => { await resetDb(); await getApp(); w = await makeWorld(); });

describe('desk: walk-in lookup, QR check-in, send-in', () => {
  it('GET /desk/patients?phone= returns the customer and family; visits limited to this hospital', async () => {
    const b = await doctorBooking(w);
    await prisma.booking.update({ where: { id: b.id }, data: { status: 'completed' } });
    const r = await api(w.sA.desk).get('/v1/desk/patients', { query: { phone: w.c1.u.phone! } });
    expect(r.body.customer).toMatchObject({ id: w.c1.u.id, name: 'Ravi Kumar' });
    expect(r.body.items.map((p: any) => p.relation).sort()).toEqual(['mother', 'self']);
    expect(r.body.items.find((p: any) => p.relation === 'self').visitsHere).toBe(1);
    expect(r.body.nextCursor).toBeNull();
    expect((await api(w.sB.desk).get('/v1/desk/patients', { query: { phone: w.c1.u.phone! } })).body.items.find((p: any) => p.relation === 'self').visitsHere).toBe(0);
    expect((await api(w.sA.desk).get('/v1/desk/patients', { query: { phone: '+919999999999' } })).body).toEqual({ customer: null, items: [], nextCursor: null });
    expect((await api(w.sA.desk).get('/v1/desk/patients', { query: { phone: w.sB.admin.phone! } })).body.customer).toBeNull();
    expect((await api(w.c1.u).get('/v1/desk/patients', { query: { phone: w.c1.u.phone! } })).statusCode).toBe(403);
    // Walk-in for a chosen family member.
    const wi = await api(w.sA.desk).post('/v1/desk/bookings', { phone: w.c1.u.phone, name: 'ignored', patientId: w.c1.mother.id, providerId: w.docA.p.id, startsAt: new Date(b.startsAt.getTime() + 15 * 60_000).toISOString() });
    expect(wi.body.booking.patientId).toBe(w.c1.mother.id);
    expect((await api(w.sA.desk).post('/v1/desk/bookings', { phone: w.c1.u.phone, name: 'x', patientId: w.c2.self.id, providerId: w.docA.p.id })).statusCode).toBe(404);
  });

  it('GET /desk/bookings/by-code/:code accepts UH:<code> or the bare code; other hospitals get 403', async () => {
    const b = await doctorBooking(w);
    const r = await api(w.sA.desk).get(`/v1/desk/bookings/by-code/${encodeURIComponent(`UH:${b.code}`)}`);
    expect(r.statusCode).toBe(200);
    expect(r.body).toMatchObject({ id: b.id, code: b.code, customerPhone: w.c1.u.phone });
    expect((await api(w.sA.desk).get(`/v1/desk/bookings/by-code/${b.code.toLowerCase()}`)).body.id).toBe(b.id);
    expect((await api(w.sB.desk).get(`/v1/desk/bookings/by-code/UH:${b.code}`)).statusCode).toBe(403);
    expect((await api(w.sA.desk).get('/v1/desk/bookings/by-code/UH:B1')).statusCode).toBe(404);
    expect((await api(w.c1.u).get(`/v1/desk/bookings/by-code/${b.code}`)).statusCode).toBe(403);
    // then check in and send in
    await api(w.sA.desk).post(`/v1/desk/bookings/${b.id}/check-in`, {});
    expect((await api(w.sA.desk).post(`/v1/desk/bookings/${b.id}/send-in`)).body.booking.status).toBe('with_doctor');
  });
});

describe('lab report: multipart/form-data', () => {
  it('file + summary JSON field', async () => {
    const b = await labBooking(w, { mode: 'lab_visit', time: '10:00' });
    await api(w.sL.lab).post(`/v1/desk/bookings/${b.id}/check-in`, {});
    await api(w.sL.lab).post(`/v1/lab/bookings/${b.id}/status`, { to: 'sample_collected' });
    const boundary = '----uhtest';
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="summary"\r\n\r\n{"inRange":7,"flagged":1,"flaggedTests":["LDL"]}\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="r.pdf"\r\nContent-Type: application/pdf\r\n\r\n`),
      Buffer.from('%PDF-1.4 multipart report'),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const app = await getApp();
    const send = (u: any, payload: Buffer) => app.inject({ method: 'POST', url: `/v1/lab/bookings/${b.id}/report`, headers: { authorization: `Bearer ${tokenFor(u)}`, 'content-type': `multipart/form-data; boundary=${boundary}` }, payload });
    expect((await send(w.sA.lab, body)).statusCode).toBe(403);
    const r = await send(w.sL.lab, body);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ booking: { status: 'report_ready' }, report: { summary: { inRange: 7, flagged: 1 } } });
    const rep = await prisma.labReport.findUniqueOrThrow({ where: { bookingId: b.id } });
    expect(rep.fileKey).toBe(`lab_report/${w.L.h.id}/${b.id}.pdf`);
  });

  it('multipart without a file or with bad summary is a 400', async () => {
    const b = await labBooking(w, { mode: 'lab_visit', time: '10:00' });
    await api(w.sL.lab).post(`/v1/desk/bookings/${b.id}/check-in`, {});
    await api(w.sL.lab).post(`/v1/lab/bookings/${b.id}/status`, { to: 'sample_collected' });
    const app = await getApp();
    const mk = (summary: string) => Buffer.from(`--x\r\nContent-Disposition: form-data; name="summary"\r\n\r\n${summary}\r\n--x--\r\n`);
    const post = (p: Buffer) => app.inject({ method: 'POST', url: `/v1/lab/bookings/${b.id}/report`, headers: { authorization: `Bearer ${tokenFor(w.sL.lab)}`, 'content-type': 'multipart/form-data; boundary=x' }, payload: p });
    expect((await post(mk('{"inRange":1,"flagged":0}'))).json().error.field).toBe('fileKey');
    expect((await post(mk('not json'))).json().error.field).toBe('summary');
  });
});

describe('lists are { items, nextCursor }', () => {
  it('customer, desk, doctor, lab and hospital lists', async () => {
    const checks: [any, string][] = [
      [w.c1.u, '/v1/patients'], [w.c1.u, '/v1/addresses'], [null, '/v1/specialties'], [w.c1.u, '/v1/reports'], [w.c1.u, '/v1/bookings'], [w.c1.u, '/v1/notifications'],
      [w.c1.u, '/v1/support/threads'], [null, '/v1/search'], [null, '/v1/labs/tests'], [null, '/v1/diet/videos'],
      [w.sA.desk, '/v1/desk/queue'], [w.docA.u, '/v1/doctor/queue'], [w.sL.lab, '/v1/lab/bookings'], [w.sL.lab, '/v1/lab/collectors'], [w.sL.collector, '/v1/lab/collector/today'],
      [w.sA.admin, '/v1/hospital/providers'], [w.sA.admin, '/v1/hospital/bookings'], [w.sA.admin, '/v1/hospital/staff'], [w.sA.admin, '/v1/hospital/lab-tests'], [w.sA.admin, '/v1/hospital/branches'], [w.sA.admin, '/v1/hospital/documents'], [w.sA.admin, '/v1/hospital/payouts'],
      [w.uh.super, '/v1/admin/bookings'], [w.uh.super, '/v1/admin/partners'], [w.uh.super, '/v1/admin/support/threads'], [w.uh.super, '/v1/admin/refunds'], [w.uh.super, '/v1/admin/settlements'],
      [w.uh.super, '/v1/admin/diet/videos'], [w.uh.super, '/v1/admin/users'], [w.uh.super, '/v1/admin/audit'],
    ];
    for (const [u, url] of checks) {
      const r = await api(u).get(url);
      expect(r.statusCode, url).toBe(200);
      expect(Array.isArray(r.body.items), url).toBe(true);
      expect('nextCursor' in r.body, url).toBe(true);
    }
  });
});

describe('admin console paths', () => {
  it('partner actions per path return the partner detail; finance owns commission', async () => {
    const s = await api(null).post('/v1/partners/signup', { hospitalName: 'Vyttila Clinic', type: 'clinic', adminName: 'A', phone: '+919845333331', city: 'Kochi', area: 'Vyttila' });
    const hid = s.body.hospitalId;
    await prisma.hospital.update({ where: { id: hid }, data: { status: 'in_review', agreementAcceptedAt: new Date() } });
    const doc = await prisma.partnerDocument.create({ data: { hospitalId: hid, kind: 'clinical_establishment', fileKey: `partner_document/${hid}/ce.pdf` } });
    const pan = await prisma.partnerDocument.create({ data: { hospitalId: hid, kind: 'pan', fileKey: `partner_document/${hid}/pan.pdf` } });
    const ops = api(w.uh.ops);
    expect((await ops.post(`/v1/admin/partners/${hid}/go-live`, { reason: 'ok' })).body.error.code).toBe('documents_unverified');
    expect((await ops.post(`/v1/admin/partners/${hid}/documents/${pan.id}/reject`, { note: 'blurry' })).body.documents.find((d: any) => d.id === pan.id)).toMatchObject({ status: 'rejected', note: 'blurry' });
    expect((await ops.post(`/v1/admin/partners/${hid}/documents/${doc.id}/verify`, {})).body.documents.find((d: any) => d.id === doc.id).status).toBe('verified');
    const live = await ops.post(`/v1/admin/partners/${hid}/go-live`, { reason: 'all good' });
    expect(live.body).toMatchObject({ id: hid, status: 'live', documents: expect.any(Array) });
    expect((await ops.post(`/v1/admin/partners/${hid}/pause`, { reason: 'complaints' })).body.status).toBe('paused');
    expect((await ops.post(`/v1/admin/partners/${hid}/resume`, {})).body.status).toBe('live');
    await prisma.hospital.update({ where: { id: hid }, data: { reviewFlag: true } });
    expect((await ops.post(`/v1/admin/partners/${hid}/clear-review`, { reason: 'checked' })).body.reviewFlag).toBe(false);
    expect((await ops.patch(`/v1/admin/partners/${hid}/commission`, { commissionBps: 900, reason: 'x' })).statusCode).toBe(403);
    expect((await api(w.uh.finance).patch(`/v1/admin/partners/${hid}/commission`, { commissionBps: 900, reason: 'promo' })).body.commissionBps).toBe(900);
    const p = await api(w.uh.super).get('/v1/admin/partners', { query: { status: 'review' } });
    expect(p.body.counts).toMatchObject({ live: 4, review: 0 });
    expect((await api(w.uh.super).get('/v1/admin/partners', { query: { q: 'vyttila' } })).body.items).toHaveLength(1);
    const aud = await api(w.uh.super).get('/v1/admin/audit', { query: { entity: 'Hospital', entityId: hid } });
    expect(aud.body.items.find((x: any) => x.action === 'partner.pause')).toMatchObject({ reason: 'complaints', actorName: 'Ops' });
  });

  it('transition returns the booking detail (and booking)', async () => {
    const b = await doctorBooking(w);
    const r = await api(w.uh.ops).post(`/v1/admin/bookings/${b.id}/transition`, { to: 'completed', reason: 'desk forgot' });
    expect(r.body).toMatchObject({ id: b.id, status: 'completed', booking: { status: 'completed' } });
    expect(r.body.timeline.at(-1)).toMatchObject({ to: 'completed', reason: 'desk forgot' });
  });

  it('support: counts incl. mine, /messages, resolve with a note, refund linked to the thread', async () => {
    const b = await doctorBooking(w);
    const t = await api(w.c1.u).post('/v1/support/threads', { message: 'talk to a person', bookingId: b.id });
    const s = api(w.uh.support);
    await s.post(`/v1/admin/support/threads/${t.body.id}/assign`, {});
    const l = await s.get('/v1/admin/support/threads', { query: { status: 'mine' } });
    expect(l.body.items).toHaveLength(1);
    expect(l.body.counts).toMatchObject({ mine: 1, with_human: 1 });
    expect((await s.post(`/v1/admin/support/threads/${t.body.id}/messages`, { body: 'Looking into it' })).statusCode).toBe(201);
    expect((await s.post('/v1/admin/refunds', { bookingId: b.id, amountPaise: 1000, reason: 'goodwill', threadId: t.body.id })).statusCode).toBe(201);
    await s.post(`/v1/admin/support/threads/${t.body.id}/resolve`, { note: 'refunded ₹10' });
    const d = await s.get(`/v1/admin/support/threads/${t.body.id}`);
    expect(d.body.status).toBe('resolved');
    expect(d.body.messages.map((m: any) => m.body)).toEqual(expect.arrayContaining(['Looking into it', 'Refund of ₹10.00 issued for ' + b.code, 'Marked resolved: refunded ₹10']));
  });

  it('users PATCH and settings PUT accept a reason; settings GET is a flat map', async () => {
    const u = await api(w.uh.super).post('/v1/admin/users', { name: 'X', email: 'x@urbanhealth.in', role: 'uh_support' });
    expect((await api(w.uh.super).patch(`/v1/admin/users/${u.body.id}`, { role: 'uh_ops', reason: 'moved team' })).body.role).toBe('uh_ops');
    const r = await api(w.uh.super).put('/v1/admin/settings', { values: { platform_fee_paise: 2100, bot_refund_cap_paise: 40000 }, reason: 'pricing review' });
    expect(r.body).toMatchObject({ platform_fee_paise: 2100, bot_refund_cap_paise: 40000, full_refund_hours: 4, half_refund_hours: 1, support_refund_cap_paise: 200000, tds_bps: 10, commission_default_bps: 1000, free_reschedule_hours: 2 });
    const a = await api(w.uh.super).get('/v1/admin/audit', { query: { entity: 'Setting' } });
    expect(a.body.items[0].reason).toBe('pricing review');
    expect((await api(w.uh.super).put('/v1/admin/settings', { values: { nope: 1 }, reason: 'x' })).body.error.code).toBe('unknown_setting');
  });

  it('diet videos filter by published', async () => {
    await prisma.dietVideo.createMany({ data: [{ title: 'a', dishName: 'a', region: 'r', youtubeId: 'aaaaaaaaaaa', durationSec: 1, published: true }, { title: 'b', dishName: 'b', region: 'r', youtubeId: 'bbbbbbbbbbb', durationSec: 1 }] });
    expect((await api(w.uh.ops).get('/v1/admin/diet/videos', { query: { published: 'false' } })).body.items.map((v: any) => v.title)).toEqual(['b']);
  });
});

describe('settlements: period view, invoices, tax exports, manual pay', () => {
  async function lastWeekCompleted() {
    const pw = previousWeek();
    const date = (n: number) => new Date(pw.from.getTime() + n * 86_400_000 + 6 * 3_600_000).toISOString().slice(0, 10);
    clock.set(new Date(pw.from.getTime() - 86_400_000));
    const a = await doctorBooking(w, { date: date(1) });
    const b = await doctorBooking(w, { date: date(1), provider: w.docB.p });
    for (const [x, desk, doc] of [[a, w.sA.desk, w.docA.u], [b, w.sB.desk, w.docB.u]] as const) {
      clock.set(x.startsAt);
      await api(desk).post(`/v1/desk/bookings/${x.id}/check-in`, {});
      await api(doc).post(`/v1/doctor/bookings/${x.id}/start`);
      await api(doc).post(`/v1/doctor/bookings/${x.id}/complete`);
    }
    clock.reset();
    return pw;
  }

  it('run returns the period view; lines carry tax ids and sequential, stable invoice numbers', async () => {
    const pw = await lastWeekCompleted();
    const period = new Date(pw.from.getTime() + 330 * 60_000).toISOString().slice(0, 10);
    const r = await api(w.uh.finance).post('/v1/admin/settlements/run', { periodFrom: period });
    expect(r.body).toMatchObject({ periodFrom: pw.from.toISOString(), totals: { bookings: 2, grossPaise: 110000 } });
    const fy = financialYear(pw.from);
    const nos = r.body.items.map((s: any) => s.invoiceNo).sort();
    expect(nos).toEqual([`UH/CI/${fy}/0001`, `UH/CI/${fy}/0002`]);
    expect(r.body.items[0]).toMatchObject({ gstin: '32AABCP1234F1Z5', pan: 'AABCP1234F', taxablePaise: 0, taxableRefundsPaise: 0, hospitalName: expect.any(String), bookings: 1 });
    // Re-run keeps numbers.
    await api(w.uh.finance).post('/v1/admin/settlements/run', { periodFrom: period });
    const again = await api(w.uh.finance).get('/v1/admin/settlements', { query: { period } });
    expect(again.body.items.map((s: any) => s.invoiceNo).sort()).toEqual(nos);
    expect(again.body.periods[0]).toEqual({ periodFrom: pw.from.toISOString(), periodTo: pw.to.toISOString() });
    // Default view is the latest period.
    expect((await api(w.uh.finance).get('/v1/admin/settlements')).body.periodFrom).toBe(pw.from.toISOString());
  });

  it('financial year runs April–March in IST', () => {
    expect(financialYear(new Date('2026-12-07T00:00:00+05:30'))).toBe('2026-27');
    expect(financialYear(new Date('2027-03-31T23:00:00+05:30'))).toBe('2026-27');
    expect(financialYear(new Date('2027-04-01T00:00:00+05:30'))).toBe('2027-28');
  });

  it('GSTR-8 and TDS CSVs tie to the lines; invoice HTML is escaped and splits GST by state', async () => {
    const pw = await lastWeekCompleted();
    const period = new Date(pw.from.getTime() + 330 * 60_000).toISOString().slice(0, 10);
    const run = await api(w.uh.finance).post('/v1/admin/settlements/run', { periodFrom: period });
    const g = await api(w.uh.finance).get('/v1/admin/settlements/gstr8.csv', { query: { period } });
    expect(g.headers['content-type']).toContain('text/csv');
    expect(g.body).toContain('exempt healthcare (TCS 0)');
    expect(g.body.trim().split('\n').at(-1)).toBe('TOTAL,,0.00,0.00,0.00,0.00,');
    const t = await api(w.uh.finance).get('/v1/admin/settlements/tds.csv', { query: { period } });
    const tdsTotal = run.body.items.reduce((a: number, s: any) => a + s.tdsPaise, 0);
    expect(t.body.trim().split('\n').at(-1)).toBe(`TOTAL,,${(110000 / 100).toFixed(2)},,${(tdsTotal / 100).toFixed(2)}`);
    await prisma.hospital.update({ where: { id: w.A.h.id }, data: { name: 'Alpha <script>alert(1)</script>' } });
    const sA = run.body.items.find((s: any) => s.hospitalId === w.A.h.id);
    const inv = await api(w.uh.finance).get(`/v1/admin/settlements/${sA.id}/invoice.html`);
    expect(inv.headers['content-type']).toContain('text/html');
    expect(inv.body).toContain(sA.invoiceNo);
    expect(inv.body).not.toContain('<script>alert(1)');
    expect(inv.body).toContain('&lt;script&gt;');
    expect(inv.body).toContain('IGST 18%'); // UH_GSTIN not set → IGST
    expect(inv.body).toContain((sA.commissionPaise / 100).toFixed(2));
    expect((await api(w.uh.ops).get(`/v1/admin/settlements/${sA.id}/invoice.html`)).statusCode).toBe(403);
    expect((await api(w.uh.finance).get('/v1/admin/settlements/gstr8.csv', { query: { period: '2020-01-06' } })).body.trim().split('\n')).toHaveLength(2);
  });

  it('pay with a UTR records an external transfer without the gateway', async () => {
    const pw = await lastWeekCompleted();
    await prisma.hospital.update({ where: { id: w.B.h.id }, data: { bankAccountRef: null } });
    const run = await api(w.uh.finance).post('/v1/admin/settlements/run', { periodFrom: new Date(pw.from.getTime() + 330 * 60_000).toISOString().slice(0, 10) });
    const sB = run.body.items.find((s: any) => s.hospitalId === w.B.h.id);
    await api(w.uh.finance).post(`/v1/admin/settlements/${sB.id}/approve`);
    const p = await api(w.uh.finance).post(`/v1/admin/settlements/${sB.id}/pay`, { utr: 'HDFCN52026121800001' });
    expect(p.body).toMatchObject({ status: 'paid', utr: 'HDFCN52026121800001', transferId: 'manual:HDFCN52026121800001' });
    expect((await prisma.ledgerEntry.aggregate({ where: { settlementId: sB.id }, _sum: { amountPaise: true } }))._sum.amountPaise).toBe(0);
  });
});
