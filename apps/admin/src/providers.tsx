import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@/api/client';
import { ToastProvider } from '@/ui/toast';
import { AuthProvider } from '@/auth/AuthContext';
import type { User } from '@/api/types';

export function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 10_000,
        retry: (n, e) => !(e instanceof ApiError && e.status >= 400 && e.status < 500) && n < 2,
        refetchOnWindowFocus: true,
      },
      mutations: { retry: false },
    },
  });
}

export function Providers({ children, client, user }: { children: ReactNode; client: QueryClient; user?: User }) {
  return (
    <QueryClientProvider client={client}>
      <ToastProvider>
        <AuthProvider initialUser={user}>{children}</AuthProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}
