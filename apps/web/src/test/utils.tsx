import { render } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import type { ReactElement } from 'react';
import { auth } from '@/api/endpoints';
import { setAccess } from '@/api/http';
import type { User } from '@/api/types';
import { Providers, routes } from '@/App';
import { MOCK_OTP } from '@/mock/server';

/** Sign in against the mock backend with the real OTP flow. */
const sessions = new Map<string, { access: string; user: User }>();
export const clearTestSessions = () => sessions.clear();
export async function signInAs(target: string): Promise<User> {
  const cached = sessions.get(target);
  if (cached) { setAccess(cached.access); return cached.user; }
  const ch = await auth.sendOtp(target, target.includes('@') ? 'email' : 'whatsapp');
  const r = await auth.verifyOtp(ch.challengeId, MOCK_OTP);
  setAccess(r.access);
  sessions.set(target, { access: r.access, user: r.user });
  return r.user;
}
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });

export function renderApp(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  return { router, ...render(<Providers client={client()}><RouterProvider router={router} /></Providers>) };
}
export function renderWithProviders(ui: ReactElement, path = '/') {
  const router = createMemoryRouter([{ path: '*', element: ui }], { initialEntries: [path] });
  return render(<Providers client={client()}><RouterProvider router={router} /></Providers>);
}
