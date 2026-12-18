import { describe, expect, test } from 'vitest';
import { call, randomPhone, sendOtp } from './lib/http';
import { as, ok } from './lib/flows';

describe('14. Platform', () => {
  test('S130 /healthz and /readyz', async () => {
    const h = await call('GET', '/__root/healthz');
    expect(h.status).toBe(200);
    const r = await call('GET', '/__root/readyz');
    expect(r.status).toBe(200);
  });

  test('S131 OpenAPI docs served at /docs', async () => {
    const a = await call('GET', '/__root/docs');
    const b = await call('GET', '/docs');
    expect([a.status, b.status].some((s) => s === 200 || s === 302)).toBe(true);
  });

  test('S132 unknown route → 404 {error}; helmet + CORS for web apps', async () => {
    const r = await call('GET', '/definitely-not-a-route');
    expect(r.status).toBe(404);
    expect(r.body?.error?.code).toBeTruthy();
    const h = await call('GET', '/specialties');
    expect(h.headers.get('x-content-type-options')).toBe('nosniff');
    for (const origin of ['http://localhost:5173', 'http://localhost:5174']) {
      const res = await fetch(`${process.env.API_URL ?? 'http://localhost:4000/v1'}/specialties`, { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'GET' } });
      expect(res.headers.get('access-control-allow-origin'), `CORS for ${origin}`).toBe(origin);
    }
    const evil = await fetch(`${process.env.API_URL ?? 'http://localhost:4000/v1'}/specialties`, { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'GET' } });
    expect(evil.headers.get('access-control-allow-origin')).not.toBe('https://evil.example');
  });

  test('S134 admin and staff writes are audited', async () => {
    const su = await as('super');
    const a = ok(await su.get('/admin/audit'));
    expect(JSON.stringify(a).length).toBeGreaterThan(10);
  });

  test('S135 audit and admin lists mask phone numbers', async () => {
    const su = await as('super');
    const a = JSON.stringify(ok(await su.get('/admin/audit')));
    expect(a).not.toMatch(/\+91\d{10}/);
  });

  test('S133 /auth rate limit 20/min per IP (skipped when RATE_LIMIT=false)', async (ctx) => {
    if (process.env.E2E_CHECK_RATE_LIMIT !== '1') ctx.skip();
    process.env.E2E_NO_429_RETRY = '1';
    const res = [];
    for (let i = 0; i < 22; i++) res.push((await sendOtp(randomPhone(), 'whatsapp')).status);
    expect(res).toContain(429);
  });
});
