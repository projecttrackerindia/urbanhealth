import { beforeEach, describe, expect, it } from 'vitest';
import { api, prisma, resetDb, getApp, makeWorld, at, day, type World } from './helpers.js';
import { maskTarget, scrubText } from '../src/lib/mask.js';
import { loadConfig } from '../src/config.js';

let w: World;
beforeEach(async () => { await resetDb(); await getApp(); w = await makeWorld(); });

describe('non-functionals (§11)', () => {
  it('healthz / readyz', async () => {
    const app = await getApp();
    expect((await app.inject({ method: 'GET', url: '/healthz' })).json()).toEqual({ ok: true });
    expect((await app.inject({ method: 'GET', url: '/readyz' })).json()).toEqual({ ok: true });
  });

  it('request id is echoed; helmet headers set; CORS allow-list', async () => {
    const app = await getApp();
    const r = await app.inject({ method: 'GET', url: '/healthz', headers: { 'x-request-id': 'req-123', origin: 'http://localhost:5173' } });
    expect(r.headers['x-request-id']).toBe('req-123');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    const bad = await app.inject({ method: 'GET', url: '/healthz', headers: { origin: 'https://evil.example' } });
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
    const expo = await app.inject({ method: 'GET', url: '/healthz', headers: { origin: 'http://localhost:8081' } });
    expect(expo.headers['access-control-allow-origin']).toBe('http://localhost:8081');
  });

  it('CORS preflight allows PATCH/PUT/DELETE with our headers from allowed origins', async () => {
    const app = await getApp();
    for (const method of ['PATCH', 'PUT', 'DELETE']) {
      for (const origin of ['http://localhost:5173', 'http://localhost:5174']) {
      const r = await app.inject({ method: 'OPTIONS', url: '/v1/me', headers: { origin, 'access-control-request-method': method, 'access-control-request-headers': 'content-type,authorization,idempotency-key' } });
      expect(r.statusCode).toBe(204);
      expect(String(r.headers['access-control-allow-methods'])).toContain(method);
      expect(String(r.headers['access-control-allow-headers']).toLowerCase()).toContain('idempotency-key');
      }
    }
    const bad = await app.inject({ method: 'OPTIONS', url: '/v1/me', headers: { origin: 'https://evil.example', 'access-control-request-method': 'DELETE' } });
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('error shape everywhere: unknown route, bad JSON, validation with field', async () => {
    const app = await getApp();
    expect((await app.inject({ method: 'GET', url: '/v1/nope' })).json()).toMatchObject({ error: { code: 'not_found' } });
    const bad = await app.inject({ method: 'POST', url: '/v1/auth/otp/send', headers: { 'content-type': 'application/json' }, payload: '{bad' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('invalid_json');
    const v = await api(null).post('/v1/auth/otp/send', { target: '+919800000000', channel: 'sms' });
    expect(v.body.error).toMatchObject({ code: 'validation_error', field: 'channel' });
  });

  it('Idempotency-Key replays the first response for 24h (no double booking)', async () => {
    const body = { type: 'doctor', mode: 'clinic', providerId: w.docA.p.id, patientId: w.c1.self.id, startsAt: at(day(2), '10:00') };
    const h = { headers: { 'idempotency-key': 'abc-1' } };
    const a = await api(w.c1.u).post('/v1/bookings', body, h);
    await new Promise((r) => setTimeout(r, 1100)); // a fresh access token (new iat) must still replay
    const b = await api(w.c1.u).post('/v1/bookings', body, h);
    expect(a.statusCode).toBe(201);
    expect(b.statusCode).toBe(201);
    expect(b.headers['idempotent-replay']).toBe('true');
    expect(b.body.booking.id).toBe(a.body.booking.id);
    expect(await prisma.booking.count()).toBe(1);
    // A different key is a new request.
    const c = await api(w.c1.u).post('/v1/bookings', body, { headers: { 'idempotency-key': 'abc-2' } });
    expect(c.statusCode).toBe(409);
    // Another user with the same key is not replayed.
    const d = await api(w.c2.u).post('/v1/bookings', { ...body, patientId: w.c2.self.id }, h);
    expect(d.headers['idempotent-replay']).toBeUndefined();
  });

  it('PII is masked for logs', () => {
    expect(maskTarget('+919876543210')).toBe('*********3210');
    expect(maskTarget('ravi.kumar@example.com')).toBe('r***@example.com');
    expect(scrubText('call +91 98765 43210 or ravi@example.com')).not.toMatch(/98765|ravi@/);
  });

  it('config refuses live modes without secrets and a default JWT secret in production', () => {
    expect(() => loadConfig({ DATABASE_URL: 'x', OTP_MODE: 'live' } as any)).toThrow(/WA_PHONE_NUMBER_ID/);
    expect(() => loadConfig({ DATABASE_URL: 'x', PAYMENTS_MODE: 'live' } as any)).toThrow(/RAZORPAY/);
    expect(() => loadConfig({ DATABASE_URL: 'x', NODE_ENV: 'production' } as any)).toThrow(/JWT_SECRET/);
    expect(loadConfig({ DATABASE_URL: 'x' } as any).supportBot).toBe('fake');
    expect(loadConfig({ DATABASE_URL: 'x', ANTHROPIC_API_KEY: 'k' } as any).supportBot).toBe('anthropic');
  });

  it('OpenAPI is served at /docs with the /v1 routes', async () => {
    const app = await getApp();
    const r = await app.inject({ method: 'GET', url: '/docs/json' });
    const spec = r.json();
    expect(spec.openapi).toMatch(/^3\./);
    expect(Object.keys(spec.paths).length).toBeGreaterThan(100);
    expect(spec.paths['/v1/bookings'].post.requestBody).toBeTruthy();
  });
});

/**
 * Route matrix: every route in the OpenAPI spec that is not public rejects anonymous callers (401);
 * every /admin route rejects hospital staff and customers (403); every /hospital, /desk, /lab, /doctor route rejects customers.
 */
describe('route matrix: auth and role on every route', () => {
  it('checks all routes', async () => {
    const app = await getApp();
    const spec = (await app.inject({ method: 'GET', url: '/docs/json' })).json();
    const PUBLIC = /^\/v1\/(auth\/(otp|refresh|logout)|search|specialties|providers|labs\/|diet\/videos|partners\/signup|payments\/razorpay\/webhook)/;
    const fill = (p: string) => p.replace(/\{[^}]+\}/g, 'x1');
    let checked = 0;
    for (const [path, ops] of Object.entries<any>(spec.paths)) {
      for (const method of Object.keys(ops)) {
        const url = fill(path);
        const m = method.toUpperCase();
        if (!PUBLIC.test(path)) {
          const r = await app.inject({ method: m as any, url, headers: { 'content-type': 'application/json' }, payload: m === 'GET' ? undefined : '{}' });
          expect(r.statusCode, `${m} ${path} anonymous`).toBe(401);
          checked++;
        }
        if (path.startsWith('/v1/admin/')) {
          for (const u of [w.sA.admin, w.c1.u]) {
            const r = await api(u)[m === 'DELETE' ? 'del' : (m.toLowerCase() as 'get')](url, m === 'GET' || m === 'DELETE' ? undefined : ({} as any));
            expect(r.statusCode, `${m} ${path} as ${u.role}`).toBe(403);
          }
        }
        if (/^\/v1\/(hospital|desk|lab|doctor)\//.test(path)) {
          const r = await api(w.c1.u)[m === 'DELETE' ? 'del' : (m.toLowerCase() as 'get')](url, m === 'GET' || m === 'DELETE' ? undefined : ({} as any));
          expect(r.statusCode, `${m} ${path} as customer`).toBe(403);
        }
      }
    }
    expect(checked).toBeGreaterThan(80);
  });
});
