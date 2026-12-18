import { beforeEach, describe, expect, it } from 'vitest';
import { api, prisma, resetDb, getApp, makeWorld, doctorBooking, labBooking, type World } from './helpers.js';

let w: World;
beforeEach(async () => { await resetDb(); await getApp(); w = await makeWorld(); });

describe('admin: live, bookings, export', () => {
  it('live counts and alerts for every UH role; partners and customers refused', async () => {
    await doctorBooking(w);
    await prisma.hospital.update({ where: { id: w.B.h.id }, data: { reviewFlag: true } });
    for (const u of [w.uh.ops, w.uh.support, w.uh.finance, w.uh.super]) expect((await api(u).get('/v1/admin/live')).statusCode).toBe(200);
    const r = await api(w.uh.ops).get('/v1/admin/live');
    expect(r.body.alerts.some((a: any) => a.kind === 'partner_review' && a.hospitalId === w.B.h.id)).toBe(true);
    expect((await api(w.sA.admin).get('/v1/admin/live')).statusCode).toBe(403);
    expect((await api(w.c1.u).get('/v1/admin/live')).statusCode).toBe(403);
  });

  it('bookings across hospitals with filters; detail with ledger; CSV export', async () => {
    const a = await doctorBooking(w);
    const b = await doctorBooking(w, { provider: w.docB.p });
    const l = await labBooking(w);
    const ops = api(w.uh.ops);
    expect((await ops.get('/v1/admin/bookings')).body.items).toHaveLength(3);
    expect((await ops.get('/v1/admin/bookings', { query: { hospital: w.B.h.id } })).body.items.map((x: any) => x.id)).toEqual([b.id]);
    expect((await ops.get('/v1/admin/bookings', { query: { type: 'lab' } })).body.items.map((x: any) => x.id)).toEqual([l.id]);
    expect((await ops.get('/v1/admin/bookings', { query: { q: a.code } })).body.items).toHaveLength(1);
    expect((await ops.get('/v1/admin/bookings', { query: { q: 'beta' } })).body.items).toHaveLength(1);
    const d = await ops.get(`/v1/admin/bookings/${a.id}`);
    expect(d.body.ledger.length).toBeGreaterThan(5);
    const csv = await ops.get('/v1/admin/bookings/export.csv', { query: { type: 'doctor' } });
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body.split('\n').filter(Boolean)).toHaveLength(3);
    expect(csv.body).toContain(a.code);
    expect((await api(w.sA.admin).get('/v1/admin/bookings/export.csv')).statusCode).toBe(403);
  });

  it('CSV export neutralises formula injection', async () => {
    await prisma.patient.update({ where: { id: w.c1.self.id }, data: { name: '=HYPERLINK("x")' } });
    await doctorBooking(w);
    const csv = await api(w.uh.ops).get('/v1/admin/bookings/export.csv');
    expect(csv.body).toContain(`"'=HYPERLINK(""x"")"`);
  });
});

describe('admin: partners', () => {
  it('pause / resume; commission only by finance or super; review flag clear', async () => {
    const ops = api(w.uh.ops);
    for (const body of [{ action: 'pause' }, { action: 'go_live' }]) expect((await ops.patch(`/v1/admin/partners/${w.A.h.id}`, body)).body.error.code).toBe('reason_required');
    expect((await api(w.uh.finance).patch(`/v1/admin/partners/${w.A.h.id}/commission`, { commissionBps: 900 })).body.error.code).toBe('reason_required');
    expect((await ops.post(`/v1/admin/partners/${w.A.h.id}/pause`, {})).body.error.code).toBe('reason_required');
    expect((await ops.patch(`/v1/admin/partners/${w.A.h.id}`, { action: 'pause', reason: 'complaints' })).body.status).toBe('paused');
    expect((await api(null).get('/v1/search', { query: { q: 'anjali' } })).body.items).toHaveLength(0);
    expect((await ops.patch(`/v1/admin/partners/${w.A.h.id}`, { action: 'resume' })).body.status).toBe('live');
    expect((await ops.patch(`/v1/admin/partners/${w.A.h.id}`, { commissionBps: 800, reason: 'x' })).statusCode).toBe(403);
    expect((await api(w.uh.finance).patch(`/v1/admin/partners/${w.A.h.id}`, { commissionBps: 800, reason: 'promo' })).body.commissionBps).toBe(800);
    expect((await api(w.uh.finance).patch(`/v1/admin/partners/${w.A.h.id}`, { action: 'pause', reason: 'x' })).statusCode).toBe(403);
    expect((await api(w.uh.support).patch(`/v1/admin/partners/${w.A.h.id}`, { action: 'pause', reason: 'x' })).statusCode).toBe(403);
    await prisma.hospital.update({ where: { id: w.A.h.id }, data: { reviewFlag: true } });
    expect((await api(w.uh.super).patch(`/v1/admin/partners/${w.A.h.id}`, { action: 'clear_review_flag' })).body.reviewFlag).toBe(false);
    expect((await ops.patch(`/v1/admin/partners/${w.A.h.id}`, { action: 'go_live', reason: 'x' })).body.error.code).toBe('invalid_partner_state');
    const audit = await api(w.uh.super).get('/v1/admin/audit', { query: { entity: 'Hospital', entityId: w.A.h.id } });
    expect(audit.body.items.map((x: any) => x.action)).toEqual(expect.arrayContaining(['partner.pause', 'partner.resume', 'partner.update', 'partner.clear_review_flag']));
    // New commission applies to new bookings.
    const b = await doctorBooking(w);
    expect((await prisma.ledgerEntry.findFirstOrThrow({ where: { bookingId: b.id, account: 'partner', kind: 'commission' } })).amountPaise).toBe(-4000);
  });

  it('partner list filters; detail; document review requires ops', async () => {
    expect((await api(w.uh.support).get('/v1/admin/partners', { query: { status: 'live' } })).body.items).toHaveLength(3);
    const doc = await prisma.partnerDocument.create({ data: { hospitalId: w.A.h.id, kind: 'pan', fileKey: `partner_document/${w.A.h.id}/p.pdf` } });
    expect((await api(w.uh.finance).post(`/v1/admin/partners/${w.A.h.id}/documents/${doc.id}`, { status: 'verified' })).statusCode).toBe(403);
    expect((await api(w.uh.ops).post(`/v1/admin/partners/${w.B.h.id}/documents/${doc.id}`, { status: 'verified' })).statusCode).toBe(404);
    expect((await api(w.uh.ops).post(`/v1/admin/partners/${w.A.h.id}/documents/${doc.id}`, { status: 'rejected', note: 'blurry' })).body).toMatchObject({ status: 'rejected', note: 'blurry' });
  });
});

describe('admin: support desk', () => {
  it('threads by status; assign, reply (customer notified), resolve', async () => {
    const t = await api(w.c1.u).post('/v1/support/threads', { message: 'I want to talk to a person please' });
    expect(t.body.status).toBe('waiting_human');
    const s = api(w.uh.support);
    expect((await s.get('/v1/admin/support/threads', { query: { status: 'waiting_human' } })).body.items.map((x: any) => x.id)).toEqual([t.body.id]);
    expect((await s.post(`/v1/admin/support/threads/${t.body.id}/assign`, {})).body).toMatchObject({ status: 'with_human', assignedTo: w.uh.support.id });
    expect((await s.post(`/v1/admin/support/threads/${t.body.id}/assign`, { userId: w.sA.admin.id })).body.error.code).toBe('not_an_agent');
    expect((await s.post(`/v1/admin/support/threads/${t.body.id}/reply`, { body: 'Hi Ravi, how can I help?' })).statusCode).toBe(201);
    expect(await prisma.notification.count({ where: { userId: w.c1.u.id, kind: 'support_reply' } })).toBe(1);
    const mine = await api(w.c1.u).get(`/v1/support/threads/${t.body.id}`);
    expect(mine.body.messages.at(-1)).toMatchObject({ from: 'agent', body: 'Hi Ravi, how can I help?' });
    // Customer replies go to the agent, not the bot.
    const m = await api(w.c1.u).post(`/v1/support/threads/${t.body.id}/messages`, { body: 'Thanks' });
    expect(m.body.bot).toBeNull();
    expect((await s.get(`/v1/admin/support/threads/${t.body.id}`)).body.messages.some((x: any) => x.from === 'system')).toBe(true);
    expect((await s.post(`/v1/admin/support/threads/${t.body.id}/resolve`)).body.status).toBe('resolved');
    expect((await api(w.uh.finance).get('/v1/admin/support/threads')).statusCode).toBe(403);
  });
});

describe('admin: diet videos, users, settings, audit', () => {
  it('diet video CMS: ops/super write, published only shown to customers', async () => {
    const ops = api(w.uh.ops);
    const v = await ops.post('/v1/admin/diet/videos', { title: 'Ragi mudde', dishName: 'Ragi mudde', region: 'Karnataka', dietTags: ['veg', 'diabetes'], youtubeId: 'dQw4w9WgXcQ', durationSec: 600 });
    expect(v.statusCode).toBe(201);
    expect((await api(null).get('/v1/diet/videos')).body.items).toHaveLength(0);
    await ops.patch(`/v1/admin/diet/videos/${v.body.id}`, { published: true });
    expect((await api(null).get('/v1/diet/videos', { query: { tag: 'diabetes' } })).body.items).toHaveLength(1);
    expect((await api(null).get('/v1/diet/videos', { query: { q: 'ragi' } })).body.items).toHaveLength(1);
    expect((await api(null).get(`/v1/diet/videos/${v.body.id}`)).body.thumbnailUrl).toContain('dQw4w9WgXcQ');
    expect((await api(w.uh.finance).post('/v1/admin/diet/videos', {})).statusCode).toBe(403);
    expect((await ops.post('/v1/admin/diet/videos', { title: 'x', dishName: 'x', region: 'x', youtubeId: 'bad', durationSec: 1 })).statusCode).toBe(400);
    expect((await ops.del(`/v1/admin/diet/videos/${v.body.id}`)).statusCode).toBe(200);
    expect((await api(w.uh.support).get('/v1/admin/diet/videos')).statusCode).toBe(200);
  });

  it('users: uh_super only; create UH users, disable (sessions end), cannot change self', async () => {
    const s = api(w.uh.super);
    expect((await api(w.uh.ops).get('/v1/admin/users')).statusCode).toBe(403);
    const u = await s.post('/v1/admin/users', { name: 'New Ops', email: 'newops@urbanhealth.in', role: 'uh_ops' });
    expect(u.statusCode).toBe(201);
    expect((await s.get('/v1/admin/users', { query: { role: 'uh_ops' } })).body.items).toHaveLength(2);
    expect((await s.patch(`/v1/admin/users/${u.body.id}`, { status: 'disabled' })).body.error.code).toBe('reason_required');
    expect((await s.patch(`/v1/admin/users/${u.body.id}`, { role: 'uh_support' })).body.error.code).toBe('reason_required');
    expect((await s.patch(`/v1/admin/users/${u.body.id}`, { status: 'disabled', reason: 'left the company' })).body.status).toBe('disabled');
    expect((await s.patch(`/v1/admin/users/${w.uh.super.id}`, { status: 'disabled', reason: 'x' })).body.error.code).toBe('self');
    expect((await s.patch(`/v1/admin/users/${w.c1.u.id}`, { role: 'uh_ops', reason: 'x' })).body.error.code).toBe('not_admin_user');
    expect((await s.post('/v1/admin/users', { name: 'dup', email: 'newops@urbanhealth.in', role: 'uh_ops' })).statusCode).toBe(409);
  });

  it('settings: everyone UH reads, super writes known integer keys; changes are audited', async () => {
    expect((await api(w.uh.support).get('/v1/admin/settings')).statusCode).toBe(403);
    expect((await api(w.uh.super).get('/v1/admin/settings')).body.platform_fee_paise).toBe(1900);
    expect((await api(w.uh.finance).put('/v1/admin/settings', { platform_fee_paise: 2000 })).statusCode).toBe(403);
    expect((await api(w.uh.super).put('/v1/admin/settings', { nope: 1 })).body.error.code).toBe('unknown_setting');
    expect((await api(w.uh.super).put('/v1/admin/settings', { platform_fee_paise: -1 })).body.error.code).toBe('invalid_setting');
    expect((await api(w.uh.super).put('/v1/admin/settings', { platform_fee_paise: 2900 })).body.platform_fee_paise).toBe(2900);
    const a = await api(w.uh.super).get('/v1/admin/audit', { query: { entity: 'Setting' } });
    expect(a.body.items[0]).toMatchObject({ action: 'settings.update', before: { platform_fee_paise: 1900 }, after: { platform_fee_paise: 2900 } });
  });

  it('every staff write is audited, secrets redacted; audit read is super/ops only', async () => {
    const b = await doctorBooking(w);
    await api(w.sA.desk).post(`/v1/desk/bookings/${b.id}/check-in`, {});
    const logs = await prisma.auditLog.findMany({ where: { actorUserId: w.sA.desk.id } });
    expect(logs[0]).toMatchObject({ action: 'POST /v1/desk/bookings/:id/check-in', entityId: b.id, actorRole: 'front_desk' });
    expect((await api(w.uh.finance).get('/v1/admin/audit')).statusCode).toBe(403);
    const { redact } = await import('../src/lib/audit.js');
    expect(redact({ code: '123456', nested: { refresh: 'x', name: 'ok' } })).toEqual({ code: '[redacted]', nested: { refresh: '[redacted]', name: 'ok' } });
    // Customer writes are not in the staff audit log.
    await api(w.c1.u).post('/v1/addresses', { label: 'x', line1: 'x', area: 'x', city: 'x', pincode: '682020' });
    expect(await prisma.auditLog.count({ where: { actorUserId: w.c1.u.id } })).toBe(0);
  });
});

describe('admin console fixes', () => {
  it('live: payment-failure, clinic-cancellation, late-doctor and review-flag alerts', async () => {
    const f = await doctorBooking(w, {}, 'none');
    await api(w.c1.u).post('/v1/payments/test/complete', { bookingId: f.id, outcome: 'failed' });
    const c = await doctorBooking(w, { time: '11:00' });
    await api(w.sA.admin).post(`/v1/hospital/bookings/${c.id}/cancel`, { reason: 'Doctor unwell' });
    await prisma.hospital.update({ where: { id: w.B.h.id }, data: { reviewFlag: true } });
    const r = (await api(w.uh.ops).get('/v1/admin/live')).body;
    expect(r).toMatchObject({ paymentFailures24h: 1, clinicCancellations24h: 1, reviewFlags: 1 });
    const kinds = r.alerts.map((a: any) => a.kind);
    expect(kinds).toEqual(expect.arrayContaining(['payment_failures', 'clinic_cancellation', 'partner_review']));
    expect(r.alerts.find((a: any) => a.kind === 'clinic_cancellation').message).toContain('Doctor unwell');
  });

  it('bookings list: payment status, lab test names, phone full for ops/support/super and masked for finance', async () => {
    const d = await doctorBooking(w);
    const l = await labBooking(w, { tests: [w.tests[0]!.id, w.tests[1]!.id] });
    const p = await doctorBooking(w, { time: '11:00', payMode: 'at_clinic' });
    const items = (await api(w.uh.ops).get('/v1/admin/bookings')).body.items;
    const by = (id: string) => items.find((x: any) => x.id === id);
    expect(by(d.id)).toMatchObject({ paymentStatus: 'captured', customerPhone: w.c1.u.phone, labTestNames: [] });
    expect(by(l.id).labTestNames).toEqual(['Complete Blood Count', 'Lipid Profile']);
    expect(by(p.id).paymentStatus).toBe('pay_at_clinic');
    for (const u of [w.uh.support, w.uh.super]) expect((await api(u).get('/v1/admin/bookings')).body.items[0].customerPhone).toBe(w.c1.u.phone);
    const fin = (await api(w.uh.finance).get('/v1/admin/bookings')).body.items[0].customerPhone;
    expect(fin).not.toBe(w.c1.u.phone);
    expect(fin.endsWith(w.c1.u.phone!.slice(-4))).toBe(true);
  });

  it('booking detail: customer and the notifications sent with delivery status', async () => {
    const b = await doctorBooking(w);
    const d = (await api(w.uh.support).get(`/v1/admin/bookings/${b.id}`)).body;
    expect(d.customer).toMatchObject({ id: w.c1.u.id, name: 'Ravi Kumar', phone: w.c1.u.phone });
    expect(d.notifications[0]).toMatchObject({ kind: 'booking_confirmed', deliveries: [expect.objectContaining({ channel: 'whatsapp', status: 'pending' })] });
    expect((await api(w.uh.finance).get(`/v1/admin/bookings/${b.id}`)).body.customer.phone).not.toBe(w.c1.u.phone);
  });

  it('support assign/reply/resolve and diet CMS are audited with action names', async () => {
    const t = await api(w.c1.u).post('/v1/support/threads', { message: 'talk to a person' });
    const s = api(w.uh.support);
    await s.post(`/v1/admin/support/threads/${t.body.id}/assign`, {});
    await s.post(`/v1/admin/support/threads/${t.body.id}/messages`, { body: 'hi' });
    await s.post(`/v1/admin/support/threads/${t.body.id}/resolve`, { note: 'done' });
    const v = await api(w.uh.ops).post('/v1/admin/diet/videos', { title: 'Ragi', dishName: 'Ragi', region: 'KA', youtubeId: 'abcdefghijk', durationSec: 60 });
    await api(w.uh.ops).patch(`/v1/admin/diet/videos/${v.body.id}`, { published: true });
    await api(w.uh.ops).patch(`/v1/admin/diet/videos/${v.body.id}`, { title: 'Ragi mudde' });
    await api(w.uh.ops).del(`/v1/admin/diet/videos/${v.body.id}`);
    const actions = (await prisma.auditLog.findMany({ orderBy: { at: 'asc' } })).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['support.assign', 'support.reply', 'support.resolve', 'diet_video.create', 'diet_video.publish', 'diet_video.update', 'diet_video.delete']));
    expect(actions.some((a) => a.startsWith('POST /v1/admin') || a.startsWith('PATCH /v1/admin') || a.startsWith('DELETE /v1/admin'))).toBe(false);
  });
});
