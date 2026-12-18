import { ApiError } from '@/api/client';
import { shouldRetry } from '../queryClient';

describe('query retry policy', () => {
  it('gives up at once on timeouts and client errors', () => {
    expect(shouldRetry(0, new ApiError('timeout', 'slow', 0))).toBe(false);
    expect(shouldRetry(0, new ApiError('not_found', 'x', 404))).toBe(false);
    expect(shouldRetry(0, new ApiError('rate_limited', 'x', 429))).toBe(false);
  });
  it('retries fast failures twice', () => {
    expect(shouldRetry(0, new ApiError('network', 'down', 0))).toBe(true);
    expect(shouldRetry(1, new ApiError('server_error', 'x', 503))).toBe(true);
    expect(shouldRetry(2, new ApiError('network', 'down', 0))).toBe(false);
  });
});
