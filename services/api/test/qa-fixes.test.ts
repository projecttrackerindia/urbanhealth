/** Fixes from the QA lane's real-HTTP run (e2e/REPORT.md). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { api, at, day, clock, prisma, resetDb, getApp, makeWorld, doctorBooking, deps, type World } from './helpers.js';
import { buildApp } from '../src/app.js';
import { createDeps } from '../src/deps.js';
import { loadConfig, parseTrustProxy } from '../src/config.js';
import { cookieOpts } from '../src/routes/auth.js';
import { signWebhook } from '../src/adapters/payments.js';
import type { SupportAgent } from '../src/adapters/support-agent.js';

let w: World;
beforeEach(async () => { await resetDb(); await getApp(); w = await makeWorld(); });
afterEach(() => clock.reset());

describe('HIGH: refresh cookie over real HTTP', () => {
  it('a server on a real port sets uh_refresh on sign-in and accepts it on refresh (dev: not Secure, SameSite=Lax, Path=/)', async () => {
    const app = await buildApp({ logger: false });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const base = `http://127.0.0.1:${(app.server.address() as any).port}/v1`;
    try {
      const h = { 'content-type': 'application/json', origin: 'http://localhost:5173' };
      const s = await (await fetch(`${base}/auth/otp/send`, { method: 'POST', headers: h, body: JSON.stringify({ target: '+919811155555', channel: 'whatsapp' }) })).json() as any;
      const v = await fetch(`${base}/auth/otp/verify`, { method: 'POST', headers: h, body: JSON.stringify({ challengeId: s.challengeId, code: '123456' }) });
      expect(v.status).toBe(200);
      expect(v.headers.get('access-control-allow-credentials')).toBe('true');
      const set = v.headers.getSetCookie().find((c) => c.startsWith('uh_refresh='))!;
      expect(set).toBeTruthy();
      expect(set).toMatch(/HttpOnly/i);
      expect(set).toMatch(/SameSite=Lax/i);
      expect(set).toMatch(/Path=\//);
      expect(set).not.toMatch(/Secure/i);
      const cookie = set.split(';')[0]!;
      const r = await fetch(`${base}/auth/refresh`, { method: 'POST', headers: { origin: 'http://localhost:5174', cookie } });
      expect(r.status).toBe(200);
      expect(r.headers.getSetCookie().find((c) => c.startsWith('uh_refresh='))).toBeTruthy();
      // The old cookie was rotated away.
      expect((await fetch(`${base}/auth/refresh`, { method: 'POST', headers: { cookie } })).status).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('production cookies are Secure and SameSite=Lax; path/domain configurable', () => {
    const prod = loadConfig({ DATABASE_URL: 'x', NODE_ENV: 'production', JWT_SECRET: 'p'.repeat(32), OTP_TEST_CODE: '481516', REFRESH_COOKIE_DOMAIN: '.urbanhealth.in' } as any);
    expect(cookieOpts(prod)).toMatchObject({ httpOnly: true, secure: true, sameSite: 'lax', path: '/', domain: '.urbanhealth.in' });
    expect(cookieOpts(loadConfig({ DATABASE_URL: 'x' } as any)).secure).toBe(false);
  });
});

describe('HIGH: X-Forwarded-For is not trusted by default', () => {
  it('parses TRUST_PROXY; refuses "true"', () => {
    expect(parseTrustProxy('false')).toBe(false);
    expect(parseTrustProxy('1')).toBe(1);
    expect(parseTrustProxy('10.0.0.0/8, 172.16.0.1')).toEqual(['10.0.0.0/8', '172.16.0.1']);
    expect(() => parseTrustProxy('true')).toThrow(/hop count/);
  });

  it('spoofed X-Forwarded-For does not change the OTP per-IP counter', async () => {
    for (let i = 0; i < 30; i++) {
      const r = await api(null).post('/v1/auth/otp/send', { target: `+9198110${String(i).padStart(5, '0')}`, channel: 'whatsapp' }, { headers: { 'x-forwarded-for': `203.0.113.${i}` } });
      expect(r.statusCode).toBe(200);
    }
    const r = await api(null).post('/v1/auth/otp/send', { target: '+919811099999', channel: 'whatsapp' }, { headers: { 'x-forwarded-for': '198.51.100.7' } });
    expect(r.body.error.code).toBe('otp_limit');
    expect(new Set((await prisma.otpChallenge.findMany()).map((c) => c.ip))).toEqual(new Set(['127.0.0.1']));
  });

  it('spoofed X-Forwarded-For does not change the /auth rate-limit key; with TRUST_PROXY=1 the proxy header is used', async () => {
    const run = async (trust: string) => {
      const d = createDeps({ ...loadConfig(), RATE_LIMIT: true, trustProxy: parseTrustProxy(trust) });
      await d.redis!.flushdb();
      const app = await buildApp({ deps: d, logger: false });
      let limited = 0;
      for (let i = 0; i < 22; i++) {
        const r = await app.inject({ method: 'POST', url: '/v1/auth/logout', headers: { 'content-type': 'application/json', 'x-forwarded-for': `203.0.113.${i}` }, payload: '{}' });
        if (r.statusCode === 429) limited++;
      }
      await app.close();
      await d.cache.close();
      return limited;
    };
    expect(await run('false')).toBe(2);
    expect(await run('1')).toBe(0);
  });
});

describe('MED: admin settings are uh_super only', () => {
  it('GET and PUT', async () => {
    for (const u of [w.uh.ops, w.uh.support, w.uh.finance]) {
      expect((await api(u).get('/v1/admin/settings')).statusCode).toBe(403);
      expect((await api(u).put('/v1/admin/settings', { values: { platform_fee_paise: 1 }, reason: 'x' })).statusCode).toBe(403);
    }
    expect((await api(w.uh.super).get('/v1/admin/settings')).statusCode).toBe(200);
  });
});

describe('MED: refund demands above the bot cap go to a person, with a summary', () => {
  it('fake bot hands over and writes a summary for staff only', async () => {
    const b = await doctorBooking(w, { provider: w.docA2.p }); // ₹919 paid
    const t = await api(w.c1.u).post('/v1/support/threads', { message: `I want a refund of ₹919 for ${b.code}`, bookingId: b.id });
    expect(t.body.status).toBe('waiting_human');
    expect(t.body.messages.at(-1).body).toContain('needs a person');
    expect(t.body.summary).toBeUndefined();
    const staff = await api(w.uh.support).get(`/v1/admin/support/threads/${t.body.id}`);
    expect(staff.body.summary).toContain('Ravi Kumar');
    expect(staff.body.summary).toContain(b.code);
    expect(staff.body.summary).toContain('refund request above the bot limit');
    expect((await api(w.uh.support).get('/v1/admin/support/threads')).body.items[0].summary).toBeTruthy();
    expect(await prisma.refund.count()).toBe(0);
  });

  it('a small booking stays with the bot', async () => {
    const b = await doctorBooking(w, { mode: 'video' }); // ₹419; refundable 41900 < 50000
    const t = await api(w.c1.u).post('/v1/support/threads', { message: `refund for ${b.code}?` });
    expect(t.body.status).toBe('bot');
  });

  it('server-side guard: even an agent that answers by itself is overridden', async () => {
    const b = await doctorBooking(w, { provider: w.docA2.p });
    const d = deps();
    const orig = d.supportAgent;
    d.supportAgent = { respond: async () => ({ reply: 'Sure, refunds take 5 days.', confidence: 'high', handoff: false, toolCalls: [] }) } satisfies SupportAgent;
    try {
      const t = await api(w.c1.u).post('/v1/support/threads', { message: `Give my money back for ${b.code}` });
      expect(t.body.status).toBe('waiting_human');
      expect((await prisma.supportThread.findUniqueOrThrow({ where: { id: t.body.id } })).summary).toContain('refund request above the bot limit');
    } finally { d.supportAgent = orig; }
  });
});

describe('LOW: signed webhook for an unknown order', () => {
  it('is acknowledged (200, ignored) so Razorpay stops retrying; a bad signature is still 401', async () => {
    const raw = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_x', order_id: 'order_unknown', amount: 100 } } } });
    const app = await getApp();
    const ok = await app.inject({ method: 'POST', url: '/v1/payments/razorpay/webhook', headers: { 'content-type': 'application/json', 'x-razorpay-signature': signWebhook(raw, 'whsec_test') }, payload: raw });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ ok: true, ignored: true });
    const bad = await app.inject({ method: 'POST', url: '/v1/payments/razorpay/webhook', headers: { 'content-type': 'application/json', 'x-razorpay-signature': 'nope' }, payload: raw });
    expect(bad.statusCode).toBe(401);
  });
});

describe('test hooks (test mode only)', () => {
  it('clock + job run: payment expiry and OTP expiry end to end', async () => {
    const b = await doctorBooking(w, {}, 'none');
    const t = await api(null).post('/v1/test/clock', { now: new Date(Date.now() + 16 * 60_000).toISOString() });
    expect(t.statusCode).toBe(200);
    const r = await api(null).post('/v1/test/jobs/payment-expiry/run');
    expect(r.body.result.moved).toBe(1);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).status).toBe('payment_failed');
    await api(null).post('/v1/test/clock', {});
    const s = await api(null).post('/v1/auth/otp/send', { target: '+919811166666', channel: 'whatsapp' });
    await api(null).post('/v1/test/clock', { now: new Date(Date.now() + 6 * 60_000).toISOString() });
    expect((await api(null).post('/v1/auth/otp/verify', { challengeId: s.body.challengeId, code: '123456' })).body.error.code).toBe('otp_expired');
    expect((await api(null).post('/v1/test/clock', { now: null })).body.now.slice(0, 16)).toBe(new Date().toISOString().slice(0, 16));
    for (const name of ['reminders', 'no-show-sweep', 'video-doctor-late', 'settlement-weekly', 'follow-up-due']) expect((await api(null).post(`/v1/test/jobs/${name}/run`)).statusCode).toBe(200);
    expect((await api(null).post('/v1/test/jobs/drop-tables/run')).statusCode).toBe(400);
  });

  it('reset-rate-limits clears OTP counters but keeps pending codes valid', async () => {
    for (let i = 0; i < 5; i++) { clock.set(new Date(Date.now() + i * 31_000)); await api(null).post('/v1/auth/otp/send', { target: '+919811177777', channel: 'whatsapp' }); }
    clock.set(new Date(Date.now() + 6 * 31_000));
    expect((await api(null).post('/v1/auth/otp/send', { target: '+919811177777', channel: 'whatsapp' })).body.error.code).toBe('otp_limit');
    expect((await api(null).post('/v1/test/reset-rate-limits')).body.ok).toBe(true);
    const s = await api(null).post('/v1/auth/otp/send', { target: '+919811177777', channel: 'whatsapp' });
    expect(s.body.error?.code ?? 'ok').toBe('ok');
    expect(s.statusCode).toBe(200);
    expect((await api(null).post('/v1/auth/otp/verify', { challengeId: s.body.challengeId, code: '123456' })).statusCode).toBe(200);
  });

  it('404 in production or with live OTP / payments', async () => {
    const envs = [
      { NODE_ENV: 'production', JWT_SECRET: 'p'.repeat(32), OTP_TEST_CODE: '481516' },
      { OTP_MODE: 'live', WA_PHONE_NUMBER_ID: '1', WA_TOKEN: 't', SMTP_URL: 'smtp://127.0.0.1:1', MAIL_FROM: 'a@b.c' },
      { PAYMENTS_MODE: 'live', RAZORPAY_KEY_ID: 'rzp_live_x', RAZORPAY_KEY_SECRET: 'y' },
    ];
    for (const e of envs) {
      const cfg = loadConfig({ ...process.env, ...e } as any);
      expect(cfg.testHooks).toBe(false);
      const d = createDeps(cfg);
      const app = await buildApp({ deps: d, logger: false });
      for (const url of ['/v1/test/clock', '/v1/test/jobs/reminders/run', '/v1/test/reset-rate-limits']) {
        expect((await app.inject({ method: 'POST', url, headers: { 'content-type': 'application/json' }, payload: '{}' })).statusCode, `${url} ${JSON.stringify(e)}`).toBe(404);
      }
      await app.close();
      await d.cache.close();
    }
  });
});

describe('new desk screens', () => {
  it('calendar: this hospital\'s bookings in range plus each doctor\'s week; scoped; ≤ 31 days', async () => {
    const a = await doctorBooking(w, { date: day(2), time: '09:00' });
    const b = await doctorBooking(w, { date: day(3), time: '09:00', provider: w.docA2.p });
    await doctorBooking(w, { date: day(2), time: '09:00', provider: w.docB.p });
    await doctorBooking(w, { date: day(2), time: '10:00' }, 'none'); // unpaid: hidden
    const r = await api(w.sA.desk).get('/v1/desk/calendar', { query: { from: day(2), to: day(3) } });
    expect(r.body).toMatchObject({ from: day(2), to: day(3) });
    expect(r.body.items.map((x: any) => x.id)).toEqual([a.id, b.id]);
    expect(r.body.items[0]).toMatchObject({ code: a.code, customerPhone: w.c1.u.phone, provider: { name: 'Dr. Anjali Menon' }, tokenNo: 1 });
    expect(r.body.schedules.map((s: any) => s.providerId).sort()).toEqual([w.docA.p.id, w.docA2.p.id, w.groupA.p.id, w.dietA.p.id].sort());
    expect(r.body.schedules.find((s: any) => s.providerId === w.docA.p.id).week).toHaveLength(14);
    const one = await api(w.sA.desk).get('/v1/desk/calendar', { query: { from: day(2), to: day(3), providerId: w.docA2.p.id } });
    expect(one.body.items.map((x: any) => x.id)).toEqual([b.id]);
    expect(one.body.schedules).toHaveLength(1);
    expect((await api(w.sA.desk).get('/v1/desk/calendar', { query: { from: day(2), to: day(3), providerId: w.docB.p.id } })).statusCode).toBe(403);
    expect((await api(w.sA.desk).get('/v1/desk/calendar', { query: { from: day(3), to: day(2) } })).body.error.code).toBe('invalid_range');
    expect((await api(w.sA.desk).get('/v1/desk/calendar', { query: { from: day(0), to: day(30) } })).statusCode).toBe(200);
    expect((await api(w.sA.desk).get('/v1/desk/calendar', { query: { from: day(0), to: day(31) } })).body.error.code).toBe('range_too_long');
    expect((await api(w.docA.u).get('/v1/desk/calendar', { query: { from: day(2), to: day(3) } })).statusCode).toBe(403);
  });

  it('recent patients: only patients who booked here; visits, last visit, next booking; searchable; paginated', async () => {
    const past = await doctorBooking(w, { date: day(1) });
    await doctorBooking(w, { date: day(2), customer: w.c2 });
    const next = await doctorBooking(w, { date: day(3), time: '11:00' });
    await doctorBooking(w, { date: day(4), provider: w.docB.p, customer: w.c2, patientId: w.c2.mother.id });
    await prisma.booking.update({ where: { id: past.id }, data: { status: 'completed' } });
    clock.set(new Date(past.endsAt.getTime() + 3_600_000));
    const r = await api(w.sA.desk).get('/v1/desk/patients/recent');
    expect(r.body.items.map((p: any) => p.name)).toEqual(['Ravi Kumar', 'Deepa Thomas']);
    expect(r.body.items[0]).toMatchObject({ id: w.c1.self.id, relation: 'self', customerPhone: w.c1.u.phone, visits: 1, lastVisitAt: past.startsAt.toISOString(), nextBookingAt: next.startsAt.toISOString() });
    expect(r.body.items[1]).toMatchObject({ visits: 0, lastVisitAt: null, nextBookingAt: expect.any(String) });
    expect((await api(w.sA.desk).get('/v1/desk/patients/recent', { query: { q: 'deepa' } })).body.items.map((p: any) => p.name)).toEqual(['Deepa Thomas']);
    expect((await api(w.sA.desk).get('/v1/desk/patients/recent', { query: { q: past.code } })).body.items.map((p: any) => p.name)).toEqual(['Ravi Kumar']);
    const p1 = await api(w.sA.desk).get('/v1/desk/patients/recent', { query: { limit: 1 } });
    expect(p1.body.items).toHaveLength(1);
    const p2 = await api(w.sA.desk).get('/v1/desk/patients/recent', { query: { limit: 1, cursor: p1.body.nextCursor } });
    expect(p2.body.items.map((p: any) => p.name)).toEqual(['Deepa Thomas']);
    expect(p2.body.nextCursor).toBeNull();
    expect((await api(w.sB.desk).get('/v1/desk/patients/recent')).body.items.map((p: any) => p.name)).toEqual(['Deepa Thomas Mother']);
    expect((await api(w.c1.u).get('/v1/desk/patients/recent')).statusCode).toBe(403);
  });

  it('billing: collected by method, due, online; item fields', async () => {
    clock.set(new Date(at(day(0), '07:00')));
    const a = await doctorBooking(w, { date: day(0), time: '09:00', payMode: 'at_clinic' });
    const b = await doctorBooking(w, { date: day(0), time: '09:15', payMode: 'at_clinic' });
    await doctorBooking(w, { date: day(0), time: '09:30', payMode: 'at_clinic' });
    await doctorBooking(w, { date: day(0), time: '09:45' });
    await api(w.sA.desk).post(`/v1/desk/bookings/${a.id}/check-in`, { paidAtClinic: true, method: 'upi' });
    await api(w.sA.desk).post(`/v1/desk/bookings/${b.id}/check-in`, { paidAtClinic: true });
    const r = await api(w.sA.desk).get('/v1/desk/billing', { query: { date: day(0) } });
    expect(r.body.totals).toEqual({ collectedPaise: 100000, cashPaise: 50000, upiPaise: 50000, cardPaise: 0, pendingPaise: 50000, onlinePaise: 51900 });
    expect(r.body.items.map((x: any) => [x.status, x.method])).toEqual([['collected', 'upi'], ['collected', 'cash'], ['due', null], ['paid_online', 'upi']]);
    expect(r.body.items[0]).toMatchObject({ code: a.code, patient: 'Ravi Kumar', doctor: 'Dr. Anjali Menon', amountPaise: 50000, collectedAt: expect.any(String) });
    expect((await api(w.sB.desk).get('/v1/desk/billing', { query: { date: day(0) } })).body.items).toHaveLength(0);
    expect((await api(w.c1.u).get('/v1/desk/billing')).statusCode).toBe(403);
  });
});

describe('admin: invite partner', () => {
  it('creates a draft hospital and admin, sends email + WhatsApp, audited; staff numbers refused', async () => {
    const r = await api(w.uh.ops).post('/v1/admin/partners/invite', { name: 'Vyttila Care Clinic', email: 'Owner@Vyttila.example', phone: '+919845777001', city: 'Kochi', type: 'clinic' });
    expect(r.statusCode).toBe(201);
    const h = await prisma.hospital.findUniqueOrThrow({ where: { id: r.body.hospitalId } });
    expect(h).toMatchObject({ status: 'draft', type: 'clinic', city: 'Kochi' });
    const u = await prisma.user.findUniqueOrThrow({ where: { id: r.body.userId } });
    expect(u).toMatchObject({ role: 'hospital_admin', hospitalId: h.id, email: 'owner@vyttila.example', phone: '+919845777001' });
    expect((await prisma.outbox.findMany({ where: { to: { in: ['owner@vyttila.example', '+919845777001'] } } })).map((o) => o.channel).sort()).toEqual(['email', 'whatsapp']);
    expect(await prisma.auditLog.count({ where: { action: 'partner.invite', entityId: h.id } })).toBe(1);
    expect((await api(w.uh.ops).post('/v1/admin/partners/invite', { name: 'Xyz Clinic', email: 'x@y.example', phone: w.sA.admin.phone, city: 'Kochi', type: 'clinic' })).body.error.code).toBe('user_exists');
    expect((await api(w.uh.finance).post('/v1/admin/partners/invite', { name: 'Xyz Clinic', email: 'x@y.example', phone: '+919845777002', city: 'Kochi', type: 'clinic' })).statusCode).toBe(403);
    // The invited admin can sign in and onboard.
    expect((await api(u).get('/v1/hospital/onboarding')).body.hospital.status).toBe('draft');
  });
});

describe('public test deployments need a private OTP test code', () => {
  it('refuses test-mode OTP in production without OTP_TEST_CODE, and uses the code when set', async () => {
    const { loadConfig } = await import('../src/config.js');
    expect(() => loadConfig({ DATABASE_URL: 'x', NODE_ENV: 'production', JWT_SECRET: 'p'.repeat(32) } as any)).toThrow(/OTP_TEST_CODE/);
    expect(loadConfig({ DATABASE_URL: 'x', NODE_ENV: 'production', JWT_SECRET: 'p'.repeat(32), OTP_TEST_CODE: '481516' } as any).OTP_TEST_CODE).toBe('481516');
    expect(() => loadConfig({ DATABASE_URL: 'x', OTP_TEST_CODE: '12ab' } as any)).toThrow();
  });
});
