// Typed HTTP client for the Urban Health API (CONTRACT §7).
// - Bearer access token on every authed call; on 401 it refreshes ONCE (single-flight, shared by
//   concurrent calls), retries the original request, and signs the user out if refresh fails.
// - Every write carries an Idempotency-Key, reused on the retry so the server can dedupe.
// - Errors are normalised to ApiError from the contract's { error: { code, message, field? } } shape.
import type { ApiErrorBody, AuthTokens } from './types';

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type Query = Record<string, string | number | boolean | undefined | null>;
export type TransportRequest = { method: Method; path: string; query?: Query; body?: unknown; headers: Record<string, string> };
export type TransportResponse = { status: number; body: unknown };
export type Transport = (req: TransportRequest) => Promise<TransportResponse>;

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 0,
    public field?: string,
    public details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
  get isNetwork() { return this.code === 'network' || this.code === 'timeout'; }
  get isAuth() { return this.status === 401 || this.code === 'session_expired'; }
}

export interface TokenStore {
  getAccess(): string | null;
  getRefresh(): string | null;
  setTokens(t: AuthTokens): void | Promise<void>;
  clear(): void | Promise<void>;
}

export type ClientOptions = {
  transport: Transport;
  tokens: TokenStore;
  onSessionExpired?: () => void;
  newIdempotencyKey?: () => string;
};

export type RequestOptions = { query?: Query; body?: unknown; auth?: boolean; idempotencyKey?: string };

export function makeIdempotencyKey() {
  const r = () => Math.random().toString(36).slice(2, 10);
  return `${Date.now().toString(36)}-${r()}-${r()}`;
}

export function buildQueryString(q?: Query) {
  if (!q) return '';
  const parts = Object.entries(q)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join('&')}` : '';
}

function toApiError(status: number, body: unknown): ApiError {
  const e = (body as ApiErrorBody | undefined)?.error;
  if (e && typeof e.code === 'string') {
    // The API puts extra data under error.details (ErrorBody in @uh/shared); flatten it for callers.
    const { code, message, field, details, ...rest } = e as typeof e & { details?: unknown };
    const extra = details && typeof details === 'object' && !Array.isArray(details) ? (details as Record<string, unknown>) : details !== undefined ? { details } : {};
    return new ApiError(code, message ?? code, status, field, { ...rest, ...extra });
  }
  return new ApiError(status >= 500 ? 'server_error' : 'http_error', `Request failed (${status})`, status);
}

export function createApiClient(opts: ClientOptions) {
  const { transport, tokens } = opts;
  const newKey = opts.newIdempotencyKey ?? makeIdempotencyKey;
  let refreshing: Promise<boolean> | null = null;

  async function send(method: Method, path: string, o: RequestOptions, key: string | undefined) {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (o.body !== undefined) headers['Content-Type'] = 'application/json';
    if (key) headers['Idempotency-Key'] = key;
    const access = o.auth === false ? null : tokens.getAccess();
    if (access) headers.Authorization = `Bearer ${access}`;
    try {
      return await transport({ method, path, query: o.query, body: o.body, headers });
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw new ApiError('network', "You're offline or the server can't be reached.", 0);
    }
  }

  /** Single-flight refresh: concurrent 401s share one /auth/refresh call. */
  function refreshOnce(): Promise<boolean> {
    if (!refreshing) {
      refreshing = (async () => {
        const refresh = tokens.getRefresh();
        if (!refresh) return false;
        try {
          const res = await transport({ method: 'POST', path: '/auth/refresh', body: { refresh }, headers: { 'Content-Type': 'application/json', 'Idempotency-Key': newKey() } });
          if (res.status >= 200 && res.status < 300) {
            await tokens.setTokens(res.body as AuthTokens);
            return true;
          }
          return false;
        } catch {
          // Network failure during refresh: keep the session, surface as network error.
          throw new ApiError('network', "You're offline or the server can't be reached.", 0);
        }
      })().finally(() => {
        refreshing = null;
      });
    }
    return refreshing;
  }

  async function request<T>(method: Method, path: string, o: RequestOptions = {}): Promise<T> {
    const key = method === 'GET' ? undefined : (o.idempotencyKey ?? newKey());
    let res = await send(method, path, o, key);
    if (res.status === 401 && o.auth !== false) {
      const ok = await refreshOnce();
      if (!ok) {
        await tokens.clear();
        opts.onSessionExpired?.();
        throw new ApiError('session_expired', 'Your session ended. Please sign in again.', 401);
      }
      res = await send(method, path, o, key);
      if (res.status === 401) {
        await tokens.clear();
        opts.onSessionExpired?.();
        throw new ApiError('session_expired', 'Your session ended. Please sign in again.', 401);
      }
    }
    if (res.status < 200 || res.status >= 300) throw toApiError(res.status, res.body);
    return res.body as T;
  }

  return {
    request,
    get: <T>(path: string, query?: Query, o: Omit<RequestOptions, 'query'> = {}) => request<T>('GET', path, { ...o, query }),
    post: <T>(path: string, body?: unknown, o: Omit<RequestOptions, 'body'> = {}) => request<T>('POST', path, { ...o, body: body ?? {} }),
    put: <T>(path: string, body?: unknown, o: Omit<RequestOptions, 'body'> = {}) => request<T>('PUT', path, { ...o, body: body ?? {} }),
    patch: <T>(path: string, body?: unknown, o: Omit<RequestOptions, 'body'> = {}) => request<T>('PATCH', path, { ...o, body: body ?? {} }),
    del: <T>(path: string, o: RequestOptions = {}) => request<T>('DELETE', path, o),
  };
}
export type ApiClient = ReturnType<typeof createApiClient>;

/** Real network transport (fetch), with a 10 s timeout. */
export function fetchTransport(baseUrl: string, timeoutMs = 10_000): Transport {
  const base = baseUrl.replace(/\/$/, '');
  return async ({ method, path, query, body, headers }) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(base + path + buildQueryString(query), {
        method,
        headers,
        body: body === undefined || method === 'GET' ? undefined : JSON.stringify(body),
        signal: ctrl.signal,
      });
      const text = await res.text();
      let parsed: unknown = undefined;
      if (text) {
        try { parsed = JSON.parse(text); } catch { parsed = { error: { code: 'bad_json', message: 'Unexpected response from server' } }; }
      }
      return { status: res.status, body: parsed };
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') throw new ApiError('timeout', 'The server took too long to answer.', 0);
      throw e;
    } finally {
      clearTimeout(timer);
    }
  };
}
