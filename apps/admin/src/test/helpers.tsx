import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { installMock } from '@/api/mock';
import { api } from '@/api/endpoints';
import { tokens } from '@/api/client';
import type { User } from '@/api/types';
import { App } from '@/App';
import { Providers, makeQueryClient } from '@/providers';

export const EMAIL = { super: 'anita@urbanhealth.in', ops: 'rahul@urbanhealth.in', support: 'divya@urbanhealth.in', finance: 'karthik@urbanhealth.in' } as const;

let current: ReturnType<typeof installMock> | null = null;
export function freshMock() {
  sessionStorage.clear();
  tokens.set(null);
  current = installMock({ fresh: true });
  return current;
}

export async function signInAs(email: string): Promise<User> {
  if (current) current.db.otpSends.length = 0; // tests switch users faster than the 30s resend rule
  const ch = await api.auth.send({ target: email, channel: 'email' });
  const r = await api.auth.verify({ challengeId: ch.challengeId, code: '123456' });
  tokens.set(r.access);
  return r.user;
}

export async function renderApp(path: string, who?: keyof typeof EMAIL) {
  const server = freshMock();
  const user = who ? await signInAs(EMAIL[who]) : undefined;
  const client = makeQueryClient();
  client.setDefaultOptions({ queries: { retry: false, staleTime: Infinity, refetchInterval: false } });
  const utils = render(
    <MemoryRouter initialEntries={[path]}>
      <Providers client={client} user={user}><App /></Providers>
    </MemoryRouter>,
  );
  return { ...utils, server, user };
}
