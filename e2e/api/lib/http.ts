// Minimal fetch client for the contract §7 API. Tolerant of shape differences, strict on status codes.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const API_URL = (process.env.API_URL ?? 'http://localhost:4000/v1').replace(/\/$/, '');
export const OTP_CODE = process.env.OTP_CODE ?? '123456';
const ROOT = API_URL.replace(/\/v1$/, '');

export type Res<T = any> = { status: number; body: T; text: string; headers: Headers; ms: number };
export type ReqOpts = { token?: string | null; body?: unknown; headers?: Record<string, string>; idem?: string | false; query?: Record<string, unknown>; raw?: boolean };

function qs(q?: Record<string, unknown>) {
  if (!q) return '';
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

export async function call<T = any>(method: string, p: string, o: ReqOpts = {}): Promise<Res<T>> {
  const headers: Record<string, string> = { Accept: 'application/json', ...(o.headers ?? {}) };
  if (o.token) headers.Authorization = `Bearer ${o.token}`;
  // Each simulated client gets its own IP (API runs with trustProxy) so the 5-codes/hour/IP OTP limit
  // applies per test client rather than to the whole suite. Pass headers['X-Forwarded-For'] to pin one.
  if (p.startsWith('/auth/') && !headers['X-Forwarded-For'] && process.env.E2E_SAME_IP !== '1') headers['X-Forwarded-For'] = fakeIp();
  if (method !== 'GET' && o.idem !== false) headers['Idempotency-Key'] = o.idem ?? randomUUID();
  const noReset = headers['x-e2e-noreset'] === '1'; delete headers['x-e2e-noreset'];
  let body: string | undefined;
  if (o.body !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(o.body); }
  const url = (p.startsWith('http') ? p : p.startsWith('/__root') ? ROOT + p.slice(7) : API_URL + p) + qs(o.query);
  const t0 = Date.now();
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, { method, headers, body });
    } catch (e: any) {
      throw new Error(`${method} ${url} → network error: ${e?.cause?.code ?? e?.message}`);
    }
    const text = await res.text();
    // Survive the /auth rate limit (20/min/IP) when the API runs with RATE_LIMIT on.
    if (res.status === 429 && attempt < 2 && p.startsWith('/auth/') && process.env.E2E_NO_429_RETRY !== '1' && !/resend|too_soon|hour/i.test(text)) {
      const ra = Number(res.headers.get('retry-after') ?? '30');
      await new Promise((r) => setTimeout(r, Math.min(65, Math.max(1, ra)) * 1000));
      continue;
    }
    // OTP counters (5/hour/number, 30/hour/IP, 30 s resend) would block a suite that signs in hundreds of times:
    // in test mode, clear them via the test hook and retry once.
    if (res.status === 429 && attempt < 2 && !noReset && p === '/auth/otp/send' && /otp_limit|resend_too_soon/.test(text)) {
      const rr = await fetch(API_URL + '/test/reset-rate-limits', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => null);
      if (rr && rr.status < 300) continue;
    }
    let parsed: any = text;
    try { parsed = text ? JSON.parse(text) : null; } catch { /* csv / html */ }
    return { status: res.status, body: parsed, text, headers: res.headers, ms: Date.now() - t0 };
  }
}

export const fakeIp = () => `10.${1 + Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 255)}.${1 + Math.floor(Math.random() * 250)}`;

export const describeRes = (r: Res) => `HTTP ${r.status} ${r.text.slice(0, 300)}`;

/** Unwraps common envelope shapes: {data}, {items}, {booking}, arrays. */
export function items<T = any>(b: any): T[] {
  if (Array.isArray(b)) return b;
  if (!b || typeof b !== 'object') return [];
  for (const k of ['items', 'data', 'results', 'bookings', 'rows', 'list', 'slots', 'providers', 'tests', 'threads', 'settlements', 'partners', 'notifications', 'reports', 'queue']) {
    if (Array.isArray(b[k])) return b[k];
  }
  return [];
}

/** First defined key. */
export function pick<T = any>(o: any, ...keys: string[]): T | undefined {
  if (!o) return undefined;
  for (const k of keys) {
    const parts = k.split('.');
    let v = o;
    for (const part of parts) v = v?.[part];
    if (v !== undefined && v !== null) return v as T;
  }
  return undefined;
}

export class Actor {
  constructor(public label: string, public token: string, public refresh: string | null, public user: any) {}
  get id(): string { return this.user?.id; }
  get role(): string { return this.user?.role; }
  get hospitalId(): string | null { return this.user?.hospitalId ?? null; }
  private async req<T>(m: string, p: string, o: Omit<ReqOpts, 'token'> = {}) {
    let r = await call<T>(m, p, { ...o, token: this.token });
    if (r.status === 401 && this.refresh) {
      const rr = await call('POST', '/auth/refresh', { body: { refresh: this.refresh, refreshToken: this.refresh } });
      if (rr.status < 300 && rr.body?.access) {
        this.token = rr.body.access; this.refresh = rr.body.refresh ?? this.refresh;
        r = await call<T>(m, p, { ...o, token: this.token });
      }
    }
    return r;
  }
  get<T = any>(p: string, query?: Record<string, unknown>) { return this.req<T>('GET', p, { query }); }
  post<T = any>(p: string, body?: unknown, o: Omit<ReqOpts, 'token' | 'body'> = {}) { return this.req<T>('POST', p, { ...o, body: body ?? {} }); }
  put<T = any>(p: string, body?: unknown, o: Omit<ReqOpts, 'token' | 'body'> = {}) { return this.req<T>('PUT', p, { ...o, body: body ?? {} }); }
  patch<T = any>(p: string, body?: unknown) { return this.req<T>('PATCH', p, { body: body ?? {} }); }
  del<T = any>(p: string) { return this.req<T>('DELETE', p); }
  /** multipart/form-data upload (lab report). */
  async postForm<T = any>(p: string, fields: Record<string, string | Blob>, fileName = 'report.pdf'): Promise<Res<T>> {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) typeof v === 'string' ? fd.set(k, v) : fd.set(k, v, fileName);
    const t0 = Date.now();
    const res = await fetch(API_URL + p, { method: 'POST', body: fd, headers: { Authorization: `Bearer ${this.token}`, 'Idempotency-Key': randomUUID() } });
    const text = await res.text();
    let body: any = text; try { body = JSON.parse(text); } catch { /* */ }
    return { status: res.status, body, text, headers: res.headers, ms: Date.now() - t0 };
  }
}

// ---------- sign in ----------
export type Channel = 'whatsapp' | 'email';
export async function sendOtp(target: string, channel: Channel) {
  return call('POST', '/auth/otp/send', { body: { target, channel } });
}
export async function verifyOtp(challengeId: string, code = OTP_CODE) {
  return call('POST', '/auth/otp/verify', { body: { challengeId, code } });
}
export const challengeOf = (r: Res) => pick<string>(r.body, 'challengeId', 'id', 'challenge.id');

export async function signIn(target: string, label = target): Promise<Actor & { isNew?: boolean }> {
  const channel: Channel = target.includes('@') ? 'email' : 'whatsapp';
  const s = await sendOtp(target, channel);
  if (s.status >= 300) throw new Error(`OTP send for ${label} failed: ${describeRes(s)}`);
  const v = await verifyOtp(challengeOf(s)!);
  if (v.status >= 300) throw new Error(`OTP verify for ${label} failed: ${describeRes(v)}`);
  const a = new Actor(label, v.body.access ?? v.body.accessToken, v.body.refresh ?? v.body.refreshToken ?? null, v.body.user) as Actor & { isNew?: boolean };
  a.isNew = v.body.isNew;
  return a;
}

export function randomPhone() {
  // Indian mobile numbers start 6–9. Prefix 9 + 9 random digits.
  let s = '9';
  for (let i = 0; i < 9; i++) s += Math.floor(Math.random() * 10);
  return `+91${s}`;
}
export const randomEmail = () => `e2e+${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}@example.com`;

/** Brand-new customer with profile set up. */
export async function newCustomer(name = 'E2E Customer'): Promise<Actor> {
  const a = await signIn(randomPhone(), name);
  await a.patch('/me', { name, gender: 'female', dob: '1990-04-12', city: 'Kochi' });
  return a;
}

// ---------- staff (cached across files to respect 5 OTP sends/hour per number) ----------
const CACHE = path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', '.run', 'tokens.json');
const mem = new Map<string, Actor>();
export async function staff(key: string, target: string): Promise<Actor> {
  if (mem.has(key)) return mem.get(key)!;
  try {
    const all = JSON.parse(fs.readFileSync(CACHE, 'utf8'));
    const c = all[key];
    if (c && c.target === target) {
      const a = new Actor(key, c.token, c.refresh, c.user);
      const me = await a.get('/me');
      if (me.status === 200) { a.user = me.body?.user ?? me.body; mem.set(key, a); save(key, target, a); return a; }
    }
  } catch { /* no cache */ }
  const a = await signIn(target, key);
  mem.set(key, a); save(key, target, a);
  return a;
}
function save(key: string, target: string, a: Actor) {
  let all: any = {};
  try { all = JSON.parse(fs.readFileSync(CACHE, 'utf8')); } catch { /* none */ }
  all[key] = { target, token: a.token, refresh: a.refresh, user: a.user };
  fs.mkdirSync(path.dirname(CACHE), { recursive: true });
  fs.writeFileSync(CACHE, JSON.stringify(all, null, 1));
}

export function errCode(r: Res): string | undefined { return r.body?.error?.code; }
