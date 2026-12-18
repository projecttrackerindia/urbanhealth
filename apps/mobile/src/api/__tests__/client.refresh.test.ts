import { ApiError, createApiClient, type Transport, type TransportRequest } from '../client';

function setup(handler: (req: TransportRequest, n: number) => { status: number; body?: unknown }) {
  let access: string | null = 'old-access';
  let refresh: string | null = 'old-refresh';
  const calls: TransportRequest[] = [];
  const transport: Transport = async (req) => {
    calls.push(req);
    await new Promise((r) => setTimeout(r, 1));
    const res = handler(req, calls.length);
    return { status: res.status, body: res.body };
  };
  const tokens = {
    getAccess: () => access,
    getRefresh: () => refresh,
    setTokens: jest.fn((t: { access: string; refresh: string }) => { access = t.access; refresh = t.refresh; }),
    clear: jest.fn(() => { access = null; refresh = null; }),
  };
  const onSessionExpired = jest.fn();
  const client = createApiClient({ transport, tokens, onSessionExpired, newIdempotencyKey: (() => { let i = 0; return () => `key-${++i}`; })() });
  return { client, calls, tokens, onSessionExpired, get access() { return access; } };
}

const expired = { status: 401, body: { error: { code: 'token_expired', message: 'expired' } } };

describe('API client auth refresh', () => {
  it('sends the bearer token', async () => {
    const s = setup(() => ({ status: 200, body: { ok: true } }));
    await s.client.get('/me');
    expect(s.calls[0].headers.Authorization).toBe('Bearer old-access');
  });

  it('on 401 refreshes once, stores the rotated tokens and retries', async () => {
    const s = setup((req) => {
      if (req.path === '/auth/refresh') return { status: 200, body: { access: 'new-access', refresh: 'new-refresh' } };
      return req.headers.Authorization === 'Bearer new-access' ? { status: 200, body: { id: 'u1' } } : expired;
    });
    await expect(s.client.get('/me')).resolves.toEqual({ id: 'u1' });
    const refreshCalls = s.calls.filter((c) => c.path === '/auth/refresh');
    expect(refreshCalls).toHaveLength(1);
    expect(refreshCalls[0].body).toEqual({ refresh: 'old-refresh' });
    expect(refreshCalls[0].headers.Authorization).toBeUndefined();
    expect(s.tokens.setTokens).toHaveBeenCalledWith({ access: 'new-access', refresh: 'new-refresh' });
  });

  it('shares one refresh between concurrent 401s (single flight)', async () => {
    const s = setup((req) => {
      if (req.path === '/auth/refresh') return { status: 200, body: { access: 'new-access', refresh: 'new-refresh' } };
      return req.headers.Authorization === 'Bearer new-access' ? { status: 200, body: { path: req.path } } : expired;
    });
    const res = await Promise.all([s.client.get('/home'), s.client.get('/bookings'), s.client.get('/notifications')]);
    expect(res.map((r: any) => r.path)).toEqual(['/home', '/bookings', '/notifications']);
    expect(s.calls.filter((c) => c.path === '/auth/refresh')).toHaveLength(1);
  });

  it('reuses the same Idempotency-Key when a write is retried after refresh', async () => {
    const s = setup((req) => {
      if (req.path === '/auth/refresh') return { status: 200, body: { access: 'new-access', refresh: 'new-refresh' } };
      return req.headers.Authorization === 'Bearer new-access' ? { status: 200, body: {} } : expired;
    });
    await s.client.post('/bookings', { a: 1 });
    const writes = s.calls.filter((c) => c.path === '/bookings');
    expect(writes).toHaveLength(2);
    expect(writes[0].headers['Idempotency-Key']).toBeTruthy();
    expect(writes[1].headers['Idempotency-Key']).toBe(writes[0].headers['Idempotency-Key']);
  });

  it('signs out when the refresh token is rejected', async () => {
    const s = setup((req) => (req.path === '/auth/refresh' ? { status: 401, body: { error: { code: 'invalid_refresh', message: 'no' } } } : expired));
    await expect(s.client.get('/me')).rejects.toMatchObject({ code: 'session_expired', status: 401 });
    expect(s.tokens.clear).toHaveBeenCalled();
    expect(s.onSessionExpired).toHaveBeenCalledTimes(1);
  });

  it('does not try to refresh for unauthenticated calls', async () => {
    const s = setup(() => ({ status: 401, body: { error: { code: 'invalid_code', message: 'Wrong code' } } }));
    await expect(s.client.post('/auth/otp/verify', {}, { auth: false })).rejects.toMatchObject({ code: 'invalid_code' });
    expect(s.calls.some((c) => c.path === '/auth/refresh')).toBe(false);
  });

  it('maps contract errors and network failures to ApiError', async () => {
    const s = setup(() => ({ status: 409, body: { error: { code: 'slot_taken', message: 'Taken', field: 'startsAt' } } }));
    const err = await s.client.post('/bookings', {}).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ code: 'slot_taken', status: 409, field: 'startsAt' });

    const broken = createApiClient({ transport: async () => { throw new TypeError('Network request failed'); }, tokens: { getAccess: () => null, getRefresh: () => null, setTokens: () => {}, clear: () => {} } });
    await expect(broken.get('/home')).rejects.toMatchObject({ code: 'network', isNetwork: true });
  });
});
