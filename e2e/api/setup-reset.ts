import { beforeAll } from 'vitest';
// Each suite starts with fresh OTP / rate-limit counters (test hook) instead of a DB reset.
beforeAll(async () => {
  await fetch((process.env.API_URL ?? 'http://localhost:4000/v1') + '/test/reset-rate-limits', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => null);
  await fetch((process.env.API_URL ?? 'http://localhost:4000/v1') + '/test/clock', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"now":null}' }).catch(() => null);
});
