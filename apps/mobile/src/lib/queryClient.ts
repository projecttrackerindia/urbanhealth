import { AppState, Platform } from 'react-native';
import { focusManager, QueryClient } from '@tanstack/react-query';
import { ApiError } from '@/api/client';

/**
 * Retry policy: never on 4xx; never after a timeout (a hung server would otherwise keep skeletons up for a minute);
 * up to twice for fast failures (connection refused, 5xx). Worst case is one timeout (~10 s) before error + retry.
 */
export function shouldRetry(count: number, err: unknown) {
  if (err instanceof ApiError) {
    if (err.code === 'timeout') return false;
    if (err.status >= 400 && err.status < 500) return false;
  }
  return count < 2;
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 30 * 60_000,
      retry: shouldRetry,
      retryDelay: (n) => Math.min(800 * 2 ** n, 3000),
      networkMode: 'online',
    },
    mutations: { retry: false },
  },
});

// Refetch stale queries when the app comes back to the foreground.
if (Platform.OS !== 'web') {
  AppState.addEventListener('change', (s) => focusManager.setFocused(s === 'active'));
}
