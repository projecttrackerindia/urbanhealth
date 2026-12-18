// Low-level HTTP: base URL, access token in memory, refresh via httpOnly cookie (§3),
// Idempotency-Key on every write (§7), and the MOCK switch.
import type { ErrorBody } from './types';

export const API_URL: string = (import.meta.env.VITE_API_URL as string | undefined) || 'http://localhost:4000/v1';
export const IS_MOCK: boolean = ['1', 'true'].includes(String(import.meta.env.VITE_API_MOCK ?? ''));

export class ApiError extends Error {
  status: number; code: string; field?: string; details?: unknown;
  constructor(status: number, body: ErrorBody['error']) {
    super(body.message || body.code);
    this.status = status; this.code = body.code; this.field = body.field; this.details = body.details;
  }
}
export const isApiError = (e: unknown): e is ApiError => e instanceof ApiError;

export type Query = Record<string, string | number | boolean | null | undefined>;
export type ReqOpts = { query?: Query; body?: unknown; raw?: boolean; idempotencyKey?: string; signal?: AbortSignal };

export type Transport = (method: string, path: string, opts: ReqOpts & { access: string | null }) => Promise<{ status: number; body: unknown; text?: string }>;

let accessToken: string | null = null;
export const setAccess = (t: string | null) => { accessToken = t; };
export const getAccess = () => accessToken;

let onAuthLost: (() => void) | null = null;
export const setOnAuthLost = (fn: (() => void) | null) => { onAuthLost = fn; };

export function qs(query?: Query): string {
  if (!query) return '';
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

export const newIdemKey = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);

const fetchTransport: Transport = async (method, path, opts) => {
  const headers: Record<string, string> = { Accept: opts.raw ? 'text/csv' : 'application/json' };
  if (opts.access) headers.Authorization = `Bearer ${opts.access}`;
  if (method !== 'GET') headers['Idempotency-Key'] = opts.idempotencyKey ?? newIdemKey();
  let body: BodyInit | undefined;
  if (opts.body instanceof FormData) body = opts.body;
  else if (opts.body !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.body); }
  const res = await fetch(`${API_URL}${path}${qs(opts.query)}`, { method, headers, body, credentials: 'include', signal: opts.signal });
  const text = await res.text();
  if (opts.raw && res.ok) return { status: res.status, body: null, text };
  let parsed: unknown = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = { error: { code: 'bad_response', message: text.slice(0, 200) } }; }
  return { status: res.status, body: parsed };
};

let transport: Transport = fetchTransport;
let mockReady: Promise<void> | null = null;
async function ensureTransport() {
  if (!IS_MOCK) return;
  if (!mockReady) mockReady = import('../mock/server').then((m) => { transport = m.mockTransport; });
  await mockReady;
}
/** Tests can inject a transport directly. */
export const __setTransport = (t: Transport) => { transport = t; mockReady = Promise.resolve(); };

let refreshing: Promise<boolean> | null = null;
export async function tryRefresh(): Promise<boolean> {
  await ensureTransport();
  if (!refreshing) {
    refreshing = transport('POST', '/auth/refresh', { access: null })
      .then((r) => {
        if (r.status >= 200 && r.status < 300 && r.body && typeof r.body === 'object' && 'access' in r.body) {
          setAccess((r.body as { access: string }).access); return true;
        }
        setAccess(null); return false;
      })
      .catch(() => false)
      .finally(() => { setTimeout(() => { refreshing = null; }, 0); });
  }
  return refreshing;
}

export async function request<T>(method: string, path: string, opts: ReqOpts = {}): Promise<T> {
  await ensureTransport();
  const key = method !== 'GET' ? (opts.idempotencyKey ?? newIdemKey()) : undefined;
  let r = await transport(method, path, { ...opts, idempotencyKey: key, access: accessToken });
  if (r.status === 401 && !path.startsWith('/auth/')) {
    if (await tryRefresh()) r = await transport(method, path, { ...opts, idempotencyKey: key, access: accessToken });
    else onAuthLost?.();
  }
  if (r.status >= 400) {
    const b = (r.body as ErrorBody | null)?.error ?? { code: 'http_' + r.status, message: `Request failed (${r.status})` };
    throw new ApiError(r.status, b);
  }
  if (opts.raw) return (r.text ?? '') as T;
  return r.body as T;
}

export const http = {
  get: <T>(p: string, query?: Query, o?: Omit<ReqOpts, 'query'>) => request<T>('GET', p, { ...o, query }),
  post: <T>(p: string, body?: unknown, o?: ReqOpts) => request<T>('POST', p, { ...o, body }),
  put: <T>(p: string, body?: unknown, o?: ReqOpts) => request<T>('PUT', p, { ...o, body }),
  patch: <T>(p: string, body?: unknown, o?: ReqOpts) => request<T>('PATCH', p, { ...o, body }),
  del: <T>(p: string, o?: ReqOpts) => request<T>('DELETE', p, o),
  csv: (p: string, query?: Query) => request<string>('GET', p, { query, raw: true }),
};
