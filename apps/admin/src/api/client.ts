// HTTP client for services/api (contract §7). One transport for real fetch, one for the in-memory mock.
import type { ApiErrorBody } from './types';

export const API_URL: string = (import.meta.env.VITE_API_URL as string | undefined) || 'http://localhost:4000/v1';
export const MOCK: boolean = String(import.meta.env.VITE_API_MOCK ?? '') === '1';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public field?: string) {
    super(message);
    this.name = 'ApiError';
  }
}

export type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
export type Query = Record<string, string | number | boolean | undefined | null>;
export type TransportReq = { method: Method; path: string; query?: Query; body?: unknown; headers: Record<string, string>; accept?: 'json' | 'text' };
export type TransportRes = { status: number; body: unknown };
export type Transport = (req: TransportReq) => Promise<TransportRes>;

// ---- session token (access JWT lives in memory only; refresh is an httpOnly cookie on the real API)
let accessToken: string | null = null;
let onUnauthorized: (() => void) | null = null;
export const tokens = {
  get: () => accessToken,
  set: (t: string | null) => { accessToken = t; },
  onUnauthorized: (fn: (() => void) | null) => { onUnauthorized = fn; },
};

const qs = (q?: Query) => {
  if (!q) return '';
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const fetchTransport: Transport = async ({ method, path, query, body, headers, accept }) => {
  const res = await fetch(`${API_URL}${path}${qs(query)}`, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), Accept: accept === 'text' ? 'text/csv' : 'application/json', ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: 'include',
  });
  const text = await res.text();
  if (accept === 'text' && res.ok) return { status: res.status, body: text };
  let parsed: unknown = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = { error: { code: 'bad_response', message: text.slice(0, 200) } }; }
  return { status: res.status, body: parsed };
};

let transport: Transport = fetchTransport;
export const setTransport = (t: Transport) => { transport = t; };

const newKey = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

let refreshing: Promise<boolean> | null = null;
async function tryRefresh(): Promise<boolean> {
  refreshing ??= (async () => {
    try {
      const r = await transport({ method: 'POST', path: '/auth/refresh', body: {}, headers: {} });
      if (r.status === 200 && r.body && typeof (r.body as { access?: string }).access === 'string') {
        accessToken = (r.body as { access: string }).access;
        return true;
      }
      return false;
    } catch { return false; } finally { setTimeout(() => { refreshing = null; }, 0); }
  })();
  return refreshing;
}

export async function call<T>(method: Method, path: string, opts: { query?: Query; body?: unknown; accept?: 'json' | 'text'; noRetry?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (method !== 'GET') headers['Idempotency-Key'] = newKey();
  let res: TransportRes;
  try {
    res = await transport({ method, path, query: opts.query, body: opts.body, headers, accept: opts.accept });
  } catch (e) {
    throw new ApiError(0, 'network_error', 'Could not reach the server. Check your connection and try again.');
  }
  if (res.status === 401 && !opts.noRetry && !path.startsWith('/auth/')) {
    if (await tryRefresh()) return call<T>(method, path, { ...opts, noRetry: true });
    accessToken = null;
    onUnauthorized?.();
  }
  if (res.status >= 400) {
    const err = (res.body as ApiErrorBody | null)?.error;
    throw new ApiError(res.status, err?.code ?? 'error', err?.message ?? `Request failed (${res.status})`, err?.field);
  }
  return res.body as T;
}

export const errorMessage = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong.');
