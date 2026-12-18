import { describe, expect, test } from 'vitest';
import { Actor, call, challengeOf, errCode, items, randomEmail, randomPhone, sendOtp, signIn, verifyOtp } from './lib/http';
import { as, denied, fx, hooksAvailable, ok, resetClock, resetRateLimits, setClock, MIN } from './lib/flows';

describe('1. Sign-in and accounts', () => {
  test('S01 new customer signs in with WhatsApp OTP', async () => {
    const phone = randomPhone();
    const s = await sendOtp(phone, 'whatsapp');
    ok(s, 'send');
    expect(challengeOf(s), 'challengeId returned').toBeTruthy();
    expect(JSON.stringify(s.body), 'code must never be returned to the client').not.toContain('123456');
    const v = ok(await verifyOtp(challengeOf(s)!), 'verify');
    expect(v.access).toBeTruthy();
    expect(v.refresh).toBeTruthy();
    expect(v.isNew).toBe(true);
    expect(v.user.role).toBe('customer');
    const me = ok(await call('GET', '/me', { token: v.access }));
    expect((me.user ?? me).id).toBe(v.user.id);
  });

  test('S02 email OTP works as the fallback channel', async () => {
    const email = randomEmail();
    const s = ok(await sendOtp(email, 'email'));
    const v = ok(await verifyOtp(challengeOf({ body: s } as any)!));
    expect(v.access).toBeTruthy();
    expect(v.isNew).toBe(true);
  });

  test('S03 profile setup: PATCH /me, family member, WhatsApp consent on by default', async () => {
    const c = await signIn(randomPhone());
    const me = ok(await c.patch('/me', { name: 'Priya Raman', gender: 'female', dob: '1992-03-01', city: 'Kochi', email: randomEmail() }));
    expect((me.user ?? me).name).toBe('Priya Raman');
    const mother = ok(await c.post('/patients', { name: 'Lakshmi Raman', relation: 'mother', gender: 'female', dob: '1963-07-09' }));
    expect(mother.id).toBeTruthy();
    const list = items(ok(await c.get('/patients')));
    expect(list.some((p: any) => p.relation === 'mother')).toBe(true);
    const consents = ok(await c.get('/me/consents'));
    expect(JSON.stringify(consents)).toMatch(/whatsapp/i);
    const wa = consents.whatsapp ?? consents.whatsappUpdates ?? consents.consents?.whatsapp;
    expect(wa === true || wa?.granted === true || wa?.value === true, `WhatsApp consent default on: ${JSON.stringify(consents)}`).toBe(true);
  });

  test('S04 returning customer gets isNew:false and same user', async () => {
    const phone = randomPhone();
    const a = await signIn(phone);
    await a.patch('/me', { name: 'Returning User', gender: 'male', dob: '1990-01-01', city: 'Kochi' }); // profile complete → not new
    await new Promise((r) => setTimeout(r, 31_000)); // resend window is 30 s per number
    const b = await signIn(phone);
    expect(b.isNew).toBe(false);
    expect(b.id).toBe(a.id);
  }, 120_000);

  test('S05 five wrong codes lock the challenge', async () => {
    const s = ok(await sendOtp(randomPhone(), 'whatsapp'));
    const id = challengeOf({ body: s } as any)!;
    for (let i = 0; i < 5; i++) {
      const r = await verifyOtp(id, '000000');
      expect([400, 401, 422, 429]).toContain(r.status);
      expect(errCode(r)).toBeTruthy();
    }
    const r = await verifyOtp(id, '123456');
    expect(r.status, 'correct code after 5 wrong tries must be refused').toBeGreaterThanOrEqual(400);
    expect(errCode(r)).toMatch(/lock|attempt|too_many|expired|invalid/);
  });

  test('S06 resend within 30 s refused; max 5 sends per hour per number', async () => {
    const phone = randomPhone();
    ok(await sendOtp(phone, 'whatsapp'));
    const again = await call('POST', '/auth/otp/send', { body: { target: phone, channel: 'whatsapp' }, headers: { 'x-e2e-noreset': '1' } });
    expect(again.status, 'resend inside 30 s').toBe(429);
    expect(errCode(again)).toBe('resend_too_soon');
  });

  test('S06c sixth code to one number within an hour is refused', async () => {
    const phone = randomPhone();
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) {
      if (i) await setClock(new Date(Date.now() + i * 31_000)); // step past the 30 s resend window
      codes.push((await call('POST', '/auth/otp/send', { body: { target: phone, channel: 'whatsapp' }, headers: { 'x-e2e-noreset': '1' } })).status);
    }
    await resetClock();
    expect(codes.slice(0, 5).every((c) => c === 200), codes.join(',')).toBe(true);
    expect(codes[5]).toBe(429);
  });

  test('S06b 31st code from one IP within an hour is refused (per-IP limit 30)', async () => {
    await resetRateLimits();
    const codes: number[] = [];
    for (let i = 0; i < 31; i++) codes.push((await call('POST', '/auth/otp/send', { body: { target: randomPhone(), channel: 'whatsapp' }, headers: { 'x-e2e-noreset': '1' } })).status);
    await resetRateLimits();
    expect(codes.slice(0, 30).every((c) => c === 200), codes.join(',')).toBe(true);
    expect(codes[30]).toBe(429);
  });

  test('S07 ⏱ code expires after 5 minutes', async (ctx) => {
    if (!(await hooksAvailable())) ctx.skip();
    const s = ok(await sendOtp(randomPhone(), 'whatsapp'));
    try {
      await setClock(new Date(Date.now() + 5 * MIN + 1000));
      const r = await verifyOtp(challengeOf({ body: s } as any)!);
      expect(r.status).toBeGreaterThanOrEqual(400);
      expect(errCode(r)).toMatch(/expired/);
    } finally { await resetClock(); }
  });

  test('S08 refresh rotates; old refresh and logged-out refresh are refused', async () => {
    const c = await signIn(randomPhone());
    const r1 = ok(await call('POST', '/auth/refresh', { body: { refresh: c.refresh, refreshToken: c.refresh } }), 'refresh');
    expect(r1.access).toBeTruthy();
    const newRefresh = r1.refresh ?? r1.refreshToken;
    expect(newRefresh, 'refresh token must rotate').toBeTruthy();
    expect(newRefresh).not.toBe(c.refresh);
    const reuse = await call('POST', '/auth/refresh', { body: { refresh: c.refresh, refreshToken: c.refresh } });
    expect(reuse.status, 'reusing a rotated refresh token').toBe(401);
    ok(await call('POST', '/auth/logout', { token: r1.access, body: { refresh: newRefresh, refreshToken: newRefresh } }), 'logout');
    const after = await call('POST', '/auth/refresh', { body: { refresh: newRefresh, refreshToken: newRefresh } });
    expect(after.status, 'refresh after logout').toBe(401);
  });

  test.each([
    ['super', 'uh_super'], ['ops', 'uh_ops'], ['support', 'uh_support'], ['finance', 'uh_finance'],
    ['h1_admin', 'hospital_admin'], ['h1_desk', 'front_desk'], ['h1_doctor', 'doctor'], ['h1_dietitian', 'dietitian'],
    ['lab_staff', 'lab_staff'], ['collector1', 'collector'],
  ])('S09 staff %s signs in with role %s', async (key, role) => {
    const a = await as(key);
    expect(a.role).toBe(role);
    if (role.startsWith('uh_')) expect(a.hospitalId ?? null).toBeNull();
    else expect(a.hospitalId, 'hospital staff must have hospitalId').toBeTruthy();
  });

  test('S10 account deletion revokes sessions', async () => {
    const c = await signIn(randomPhone());
    const r = await c.del('/me');
    expect([200, 202, 204]).toContain(r.status);
    const rr = await call('POST', '/auth/refresh', { body: { refresh: c.refresh } });
    expect(rr.status, 'refresh token must be revoked after a deletion request').toBe(401);
  });

  test.each(['/me', '/bookings', '/hospital/dashboard', '/admin/live', '/desk/queue', '/doctor/queue', '/lab/bookings'])('S11 %s needs a token', async (p) => {
    const r = await call('GET', p);
    expect(r.status).toBe(401);
    expect(errCode(r)).toBeTruthy();
  });

  test('S11b customer signing in to staff areas is refused', async () => {
    const c: Actor = await signIn(randomPhone());
    for (const p of ['/hospital/dashboard', '/desk/queue', '/doctor/queue', '/lab/bookings', '/admin/live']) denied(await c.get(p), [403], undefined, p);
  });

  test.each([
    [{ target: '12345', channel: 'whatsapp' }],
    [{ target: 'not-an-email', channel: 'email' }],
    [{ target: '+919812345678', channel: 'sms' }],
    [{}],
  ])('S12 invalid OTP send %j → 400 with field', async (body) => {
    const r = await call('POST', '/auth/otp/send', { body });
    expect(r.status).toBe(400);
    expect(errCode(r)).toBeTruthy();
  });

  test('S12b fixtures sanity: customer fixture is a phone', () => {
    expect(fx('customer')).toMatch(/^\+91\d{10}$/);
  });
});
