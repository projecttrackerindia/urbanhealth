import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Role } from '@uh/shared';
import { auth as authApi } from '@/api/endpoints';
import { setAccess, setOnAuthLost, tryRefresh } from '@/api/http';
import type { User } from '@/api/types';

type AuthState = { status: 'loading' | 'signed_out' | 'signed_in'; user: User | null };
type AuthCtx = AuthState & { signIn: (access: string, user: User) => void; signOut: () => Promise<void>; role?: Role };
const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children, initial }: { children: ReactNode; initial?: AuthState }) {
  const [state, setState] = useState<AuthState>(initial ?? { status: 'loading', user: null });
  const qc = useQueryClient();

  useEffect(() => {
    if (initial) return;
    let alive = true;
    // Access token lives in memory only; the httpOnly refresh cookie restores the session on reload.
    (async () => {
      const ok = await tryRefresh();
      if (!alive) return;
      if (!ok) return setState({ status: 'signed_out', user: null });
      try { const me = await authApi.me(); if (alive) setState({ status: 'signed_in', user: me }); }
      catch { if (alive) setState({ status: 'signed_out', user: null }); }
    })();
    return () => { alive = false; };
  }, [initial]);

  useEffect(() => {
    setOnAuthLost(() => { setAccess(null); setState({ status: 'signed_out', user: null }); qc.clear(); });
    return () => setOnAuthLost(null);
  }, [qc]);

  const signIn = useCallback((access: string, user: User) => {
    setAccess(access); setState({ status: 'signed_in', user });
    // The verify response has no hospital; /me does (name shown in the sidebar).
    authApi.me().then((me) => setState((s) => (s.status === 'signed_in' && s.user?.id === me.id ? { status: 'signed_in', user: me } : s))).catch(() => {});
  }, []);
  const signOut = useCallback(async () => {
    try { await authApi.logout(); } catch { /* best effort */ }
    setAccess(null); qc.clear(); setState({ status: 'signed_out', user: null });
  }, [qc]);

  const value = useMemo(() => ({ ...state, role: state.user?.role, signIn, signOut }), [state, signIn, signOut]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth outside AuthProvider');
  return c;
}
