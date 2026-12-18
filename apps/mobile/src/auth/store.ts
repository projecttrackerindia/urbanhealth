// Session state (zustand). Tokens persist in SecureStore; the user object is cached alongside.
import { create } from 'zustand';
import type { AuthTokens, User } from '@/api/types';
import { secureStorage } from '@/lib/storage';

const K_ACCESS = 'uh.access';
const K_REFRESH = 'uh.refresh';
const K_USER = 'uh.user';

export type AuthStatus = 'loading' | 'signedOut' | 'signedIn';
type AuthState = {
  status: AuthStatus;
  access: string | null;
  refresh: string | null;
  user: User | null;
  /** True between OTP verify (isNew) and finishing ProfileSetup. */
  needsProfile: boolean;
  hydrate: () => Promise<void>;
  signIn: (t: AuthTokens & { user: User; isNew: boolean }) => Promise<void>;
  setTokens: (t: AuthTokens) => Promise<void>;
  setUser: (u: User) => Promise<void>;
  completeProfile: (u: User) => Promise<void>;
  signOut: () => Promise<void>;
};

export const useAuth = create<AuthState>((set, get) => ({
  status: 'loading',
  access: null,
  refresh: null,
  user: null,
  needsProfile: false,
  async hydrate() {
    try {
      const [access, refresh, userJson] = await Promise.all([secureStorage.get(K_ACCESS), secureStorage.get(K_REFRESH), secureStorage.get(K_USER)]);
      const user = userJson ? (JSON.parse(userJson) as User) : null;
      if (refresh) set({ status: 'signedIn', access, refresh, user, needsProfile: !!user && !user.profileComplete });
      else set({ status: 'signedOut' });
    } catch {
      set({ status: 'signedOut' });
    }
  },
  async signIn({ access, refresh, user, isNew }) {
    set({ status: 'signedIn', access, refresh, user, needsProfile: isNew || !user.profileComplete });
    await Promise.all([secureStorage.set(K_ACCESS, access), secureStorage.set(K_REFRESH, refresh), secureStorage.set(K_USER, JSON.stringify(user))]);
  },
  async setTokens({ access, refresh }) {
    set({ access, refresh });
    await Promise.all([secureStorage.set(K_ACCESS, access), secureStorage.set(K_REFRESH, refresh)]);
  },
  async setUser(user) {
    set({ user });
    await secureStorage.set(K_USER, JSON.stringify(user));
  },
  async completeProfile(user) {
    set({ user, needsProfile: false });
    await secureStorage.set(K_USER, JSON.stringify(user));
  },
  async signOut() {
    if (get().status === 'signedOut') return;
    set({ status: 'signedOut', access: null, refresh: null, user: null, needsProfile: false });
    await Promise.all([secureStorage.del(K_ACCESS), secureStorage.del(K_REFRESH), secureStorage.del(K_USER)]);
  },
}));

/** TokenStore adapter for the API client. */
export const authTokenStore = {
  getAccess: () => useAuth.getState().access,
  getRefresh: () => useAuth.getState().refresh,
  setTokens: (t: AuthTokens) => useAuth.getState().setTokens(t),
  clear: () => useAuth.getState().signOut(),
};
