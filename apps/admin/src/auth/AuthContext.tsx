import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/endpoints';
import { tokens, ApiError } from '@/api/client';
import type { OtpVerifyRes, User } from '@/api/types';
import { can, isUhRole, type Capability } from '@/lib/perm';

type State = { status: 'loading' | 'signedOut' | 'signedIn'; user: User | null };
type Ctx = State & {
  completeSignIn: (r: OtpVerifyRes) => Promise<void>;
  signOut: () => Promise<void>;
  can: (c: Capability) => boolean;
};
const AuthCtx = createContext<Ctx | null>(null);

export const STAFF_ONLY = 'This console is only for Urban Health staff. Hospital and doctor accounts sign in on the partner web app.';

export function AuthProvider({ children, initialUser }: { children: ReactNode; initialUser?: User }) {
  const qc = useQueryClient();
  const [state, setState] = useState<State>(initialUser ? { status: 'signedIn', user: initialUser } : { status: 'loading', user: null });

  useEffect(() => {
    tokens.onUnauthorized(() => { setState({ status: 'signedOut', user: null }); qc.clear(); });
    if (initialUser) return () => tokens.onUnauthorized(null);
    let alive = true;
    (async () => {
      try {
        const r = await api.auth.refresh();
        tokens.set(r.access);
        const me = r.user ?? (await api.auth.me());
        if (!alive) return;
        if (!isUhRole(me.role)) { tokens.set(null); await api.auth.logout().catch(() => {}); setState({ status: 'signedOut', user: null }); return; }
        setState({ status: 'signedIn', user: me });
      } catch {
        if (alive) setState({ status: 'signedOut', user: null });
      }
    })();
    return () => { alive = false; tokens.onUnauthorized(null); };
  }, [initialUser, qc]);

  const completeSignIn = useCallback(async (r: OtpVerifyRes) => {
    tokens.set(r.access);
    if (!isUhRole(r.user.role)) {
      await api.auth.logout().catch(() => {});
      tokens.set(null);
      throw new ApiError(403, 'staff_only', STAFF_ONLY);
    }
    setState({ status: 'signedIn', user: r.user });
  }, []);

  const signOut = useCallback(async () => {
    await api.auth.logout().catch(() => {});
    tokens.set(null);
    qc.clear();
    setState({ status: 'signedOut', user: null });
  }, [qc]);

  const value = useMemo<Ctx>(() => ({ ...state, completeSignIn, signOut, can: (c) => can(state.user?.role, c) }), [state, completeSignIn, signOut]);
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

export function useAuth() {
  const c = useContext(AuthCtx);
  if (!c) throw new Error('useAuth outside AuthProvider');
  return c;
}
