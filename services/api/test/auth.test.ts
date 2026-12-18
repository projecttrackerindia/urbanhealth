import { beforeEach, describe, expect, it } from 'vitest';
import { api, clock, fakeMsg, getApp, prisma, resetDb, makeWorld, type World } from './helpers.js';
import { buildApp } from '../src/app.js';
import { createDeps } from '../src/deps.js';
import { loadConfig } from '../src/config.js';

const anon = api(null);
const send = (target: string, channel = 'whatsapp', extra: Record<string, unknown> = {}, ip?: string) =>
  anon.post('/v1/auth/otp/send', { target, channel, ...extra }, ip ? { headers: { 'x-forwarded-for': ip } } : undefined);
const verify = (challengeId: string, code = '123456') => anon.post('/v1/auth/otp/verify', { challengeId, code });

describe('auth / OTP', () => {
  beforeEach(async () => { await resetDb(); await getApp(); });

  it('sends a WhatsApp code (test mode: nothing real sent, code 123456) and signs a new customer in', async () => {
    const s = await send('+919876543210');
    expect(s.statusCode).toBe(200);
    expect(s.body.deliveredTo).toBe('*********3210');
    expect(fakeMsg().sent[0]).toMatchObject({ channel: 'whatsapp', to: '+919876543210', template: 'uh_otp', params: ['123456'] });
    const ch = await prisma.otpChallenge.findUniqueOrThrow({ where: { id: s.body.challengeId } });
    expect(ch.codeHash).not.toContain('123456');
    expect(ch.codeHash).toHaveLength(64);
    const v = await verify(s.body.challengeId);
    expect(v.statusCode).toBe(200);
    expect(v.body).toMatchObject({ isNew: true, user: { role: 'customer', phone: '+919876543210' } });
    expect(v.body.access).toBeTruthy();
    expect(v.body.refresh).toBeTruthy();
    const me = await getApp().then((a) => a.inject({ method: 'GET', url: '/v1/me', headers: { authorization: `Bearer ${v.body.access}` } }));
    expect(JSON.parse(me.body).phone).toBe('+919876543210');
  });

  it('existing customer with a complete profile is not new', async () => {
    await prisma.user.create({ data: { phone: '+919800000001', role: 'customer', name: 'A', profileComplete: true } });
    const s = await send('+919800000001');
    expect((await verify(s.body.challengeId)).body.isNew).toBe(false);
  });

  it('email channel: to an email target, or to the email given for a phone; email_required otherwise', async () => {
    const a = await send('ravi@example.com', 'email');
    expect(a.statusCode).toBe(200);
    expect(fakeMsg().sent.at(-1)).toMatchObject({ channel: 'email', to: 'ravi@example.com' });
    expect(fakeMsg().sent.at(-1)!.text).toContain('123456');
    const v = await verify(a.body.challengeId);
    expect(v.body.user.email).toBe('ravi@example.com');

    expect((await send('+919811111111', 'email')).body.error.code).toBe('email_required');
    const b = await send('+919822222222', 'email', { email: 'Ravi2@Example.com' });
    expect(b.statusCode).toBe(200);
    expect(fakeMsg().sent.at(-1)!.to).toBe('ravi2@example.com');
    expect((await verify(b.body.challengeId)).body.user.phone).toBe('+919822222222');
  });

  it('whatsapp to an email target is rejected', async () => {
    expect((await send('x@example.com', 'whatsapp')).body.error.code).toBe('phone_required');
  });

  it('WhatsApp failure returns channel_failed (502) so the app can offer email', async () => {
    fakeMsg().failWhatsApp = true;
    const r = await send('+919876543211');
    expect(r.statusCode).toBe(502);
    expect(r.body.error.code).toBe('channel_failed');
  });

  it('resend only after 30 seconds', async () => {
    await send('+919876543212');
    const r = await send('+919876543212');
    expect(r.statusCode).toBe(429);
    expect(r.body.error.code).toBe('resend_too_soon');
    clock.set(new Date(Date.now() + 31_000));
    expect((await send('+919876543212')).statusCode).toBe(200);
  });

  it('at most 5 codes per hour per number', async () => {
    for (let i = 0; i < 5; i++) {
      clock.set(new Date(Date.now() + i * 31_000));
      expect((await send('+919876543213', 'whatsapp', {}, `10.0.0.${i}`)).statusCode).toBe(200);
    }
    clock.set(new Date(Date.now() + 6 * 31_000));
    const r = await send('+919876543213', 'whatsapp', {}, '10.0.0.99');
    expect(r.statusCode).toBe(429);
    expect(r.body.error.code).toBe('otp_limit');
    clock.set(new Date(Date.now() + 3_700_000));
    expect((await send('+919876543213', 'whatsapp', {}, '10.0.0.99')).statusCode).toBe(200);
  });

  it('at most 30 codes per hour per IP (a whole office can sign in), still 5 per number', async () => {
    for (let i = 0; i < 30; i++) expect((await send(`+9198765${String(i).padStart(5, '0')}`, 'whatsapp', {}, '10.1.1.1')).statusCode).toBe(200);
    const r = await send('+919876599999', 'whatsapp', {}, '10.1.1.1');
    expect(r.statusCode).toBe(429);
    expect(r.body.error.code).toBe('otp_limit');
  });

  it('code expires after 5 minutes', async () => {
    const s = await send('+919876543214');
    clock.set(new Date(Date.now() + 5 * 60_000 + 1000));
    const v = await verify(s.body.challengeId);
    expect(v.statusCode).toBe(400);
    expect(v.body.error.code).toBe('otp_expired');
  });

  it('at most 5 tries; then even the right code is refused', async () => {
    const s = await send('+919876543215');
    for (let i = 0; i < 4; i++) {
      const v = await verify(s.body.challengeId, '000000');
      expect(v.body.error.code).toBe('invalid_code');
      expect(v.body.error.details.attemptsLeft).toBe(4 - i);
    }
    expect((await verify(s.body.challengeId, '000000')).body.error.details.attemptsLeft).toBe(0);
    const last = await verify(s.body.challengeId, '123456');
    expect(last.statusCode).toBe(429);
    expect(last.body.error.code).toBe('too_many_attempts');
  });

  it('a code works once', async () => {
    const s = await send('+919876543216');
    expect((await verify(s.body.challengeId)).statusCode).toBe(200);
    expect((await verify(s.body.challengeId)).body.error.code).toBe('invalid_challenge');
  });

  it('validates input', async () => {
    const r = await anon.post('/v1/auth/otp/send', { target: '12', channel: 'whatsapp' });
    expect(r.statusCode).toBe(400);
    expect(r.body.error.code).toBe('validation_error');
    expect((await anon.post('/v1/auth/otp/verify', { challengeId: 'x', code: 'abc' })).statusCode).toBe(400);
  });

  it('disabled users cannot sign in', async () => {
    await prisma.user.create({ data: { phone: '+919800000002', role: 'front_desk', status: 'disabled' } });
    const s = await send('+919800000002');
    const v = await verify(s.body.challengeId);
    expect(v.statusCode).toBe(403);
    expect(v.body.error.code).toBe('account_disabled');
  });

  it('refresh rotates; reusing an old refresh token revokes every session', async () => {
    const s = await send('+919876543217');
    const v = (await verify(s.body.challengeId)).body;
    const r1 = await anon.post('/v1/auth/refresh', { refresh: v.refresh });
    expect(r1.statusCode).toBe(200);
    expect(r1.body.refresh).not.toBe(v.refresh);
    const r2 = await anon.post('/v1/auth/refresh', { refresh: r1.body.refresh });
    expect(r2.statusCode).toBe(200);
    // Replay of the first token: theft → all sessions revoked.
    expect((await anon.post('/v1/auth/refresh', { refresh: v.refresh })).statusCode).toBe(401);
    expect((await anon.post('/v1/auth/refresh', { refresh: r2.body.refresh })).statusCode).toBe(401);
  });

  it('the refresh cookie works without any special header', async () => {
    const s = await send('+919876543220');
    const app = await getApp();
    const v = await app.inject({ method: 'POST', url: '/v1/auth/otp/verify', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ challengeId: s.body.challengeId, code: '123456' }) });
    const cookie = v.cookies.find((c) => c.name === 'uh_refresh')!;
    expect(cookie).toMatchObject({ httpOnly: true, path: '/v1/auth', sameSite: 'Strict' });
    const r = await app.inject({ method: 'POST', url: '/v1/auth/refresh', cookies: { uh_refresh: cookie.value } });
    expect(r.statusCode).toBe(200);
    expect(r.cookies.find((c) => c.name === 'uh_refresh')!.value).not.toBe(cookie.value);
  });

  it('web clients get an httpOnly refresh cookie and can refresh with it', async () => {
    const s = await send('+919876543218');
    const app = await getApp();
    const v = await app.inject({ method: 'POST', url: '/v1/auth/otp/verify', headers: { 'x-client': 'web', 'content-type': 'application/json' }, payload: JSON.stringify({ challengeId: s.body.challengeId, code: '123456' }) });
    const cookie = v.cookies.find((c) => c.name === 'uh_refresh')!;
    expect(cookie.httpOnly).toBe(true);
    const r = await app.inject({ method: 'POST', url: '/v1/auth/refresh', headers: { 'x-client': 'web' }, cookies: { uh_refresh: cookie.value } });
    expect(r.statusCode).toBe(200);
  });

  it('logout revokes the refresh token', async () => {
    const s = await send('+919876543219');
    const v = (await verify(s.body.challengeId)).body;
    expect((await anon.post('/v1/auth/logout', { refresh: v.refresh })).statusCode).toBe(200);
    expect((await anon.post('/v1/auth/refresh', { refresh: v.refresh })).statusCode).toBe(401);
  });

  it('expired or forged access tokens are rejected', async () => {
    const r = await (await getApp()).inject({ method: 'GET', url: '/v1/me', headers: { authorization: 'Bearer nope' } });
    expect(r.statusCode).toBe(401);
    expect(JSON.parse(r.body).error.code).toBe('unauthorized');
  });
});

describe('profile, consents, account deletion', () => {
  let w: World;
  beforeEach(async () => { await resetDb(); await getApp(); w = await makeWorld(); });

  it('ProfileSetup: PATCH /me completes the profile and creates the self patient', async () => {
    const u = await prisma.user.create({ data: { phone: '+919811100000', role: 'customer' } });
    const r = await api(u).patch('/v1/me', { name: 'Anu', gender: 'female', dob: '1995-02-01', city: 'Kochi', email: 'anu@example.com' });
    expect(r.statusCode).toBe(200);
    expect(r.body).toMatchObject({ name: 'Anu', profileComplete: true, dob: '1995-02-01' });
    expect(await prisma.patient.count({ where: { ownerUserId: u.id, relation: 'self' } })).toBe(1);
    expect((await api(u).patch('/v1/me', { email: 'Admin@x.com' })).statusCode).toBe(200);
    await prisma.user.create({ data: { email: 'taken@example.com', role: 'customer' } });
    expect((await api(u).patch('/v1/me', { email: 'taken@example.com' })).body.error.code).toBe('email_taken');
  });

  it('GET /me includes the hospital for staff', async () => {
    const r = await api(w.sA.admin).get('/v1/me');
    expect(r.body.hospital).toMatchObject({ id: w.A.h.id, status: 'live' });
    expect((await api(null).get('/v1/me')).statusCode).toBe(401);
  });

  it('consents: WhatsApp on by default; switching off share-reports revokes grants', async () => {
    const c = api(w.c1.u);
    expect((await c.get('/v1/me/consents')).body).toEqual({ whatsapp: true, shareReports: true, marketing: false });
    await prisma.shareGrant.create({ data: { patientId: w.c1.self.id, providerId: w.docA.p.id } });
    const r = await c.put('/v1/me/consents', { shareReports: false, whatsapp: false });
    expect(r.body).toEqual({ whatsapp: false, shareReports: false, marketing: false });
    const g = await prisma.shareGrant.findFirstOrThrow({ where: { patientId: w.c1.self.id } });
    expect(g.expiresAt!.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('DELETE /me schedules deletion within 30 days and ends sessions; staff cannot', async () => {
    const r = await api(w.c1.u).del('/v1/me');
    expect(r.statusCode).toBe(200);
    expect(new Date(r.body.scheduledFor).getTime() - Date.now()).toBeGreaterThan(29 * 86_400_000);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: w.c1.u.id } })).deletionRequestedAt).not.toBeNull();
    expect((await api(w.sA.admin).del('/v1/me')).statusCode).toBe(403);
  });
});

describe('rate limits (§11)', () => {
  it('20 req/min per IP on /auth/*, 100 req/min per user elsewhere', async () => {
    await resetDb();
    const d = createDeps({ ...loadConfig(), RATE_LIMIT: true });
    await d.redis!.flushdb();
    const app = await buildApp({ deps: d, logger: false });
    const codes: number[] = [];
    for (let i = 0; i < 22; i++) {
      const r = await app.inject({ method: 'POST', url: '/v1/auth/logout', headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.9.9.9' }, payload: '{}' });
      codes.push(r.statusCode);
    }
    expect(codes.filter((c) => c === 200)).toHaveLength(20);
    expect(codes.at(-1)).toBe(429);
    const last = await app.inject({ method: 'POST', url: '/v1/auth/logout', headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.9.9.9' }, payload: '{}' });
    expect(JSON.parse(last.body).error.code).toBe('rate_limited');
    const u = await prisma.user.create({ data: { phone: '+919833300000', role: 'customer' } });
    const token = app.jwt.sign({ sub: u.id, role: 'customer', hid: null });
    let limited = 0;
    for (let i = 0; i < 102; i++) {
      const r = await app.inject({ method: 'GET', url: '/v1/specialties', headers: { authorization: `Bearer ${token}`, 'x-forwarded-for': `10.8.${i}.1` } });
      if (r.statusCode === 429) limited++;
    }
    expect(limited).toBe(2);
    await app.close();
    await d.cache.close();
  });
});
