import { NavLink, Outlet } from 'react-router-dom';
import { useIsFetching, useIsMutating, useQuery } from '@tanstack/react-query';
import { useAuth } from '@/auth/AuthContext';
import { api } from '@/api/endpoints';
import { ROLE_LABEL, type Capability } from '@/lib/perm';
import type { UhRole } from '@/api/types';
import { S } from '@/strings';
import { MOCK } from '@/api/client';

type Item = { to: string; label: string; cap: Capability; badge?: number; end?: boolean };

export function Layout() {
  const { user, can, signOut } = useAuth();
  const busy = useIsFetching() + useIsMutating() > 0;
  const support = useQuery({ queryKey: ['support', 'badge'], queryFn: () => api.support.list({ status: 'waiting_human' }), enabled: can('support.view'), refetchInterval: 30_000 });
  const waiting = support.data?.counts.waiting_human ?? 0;
  const groups: [string, Item[]][] = [
    [S.sections.ops, [
      { to: '/', label: S.nav.live, cap: 'live.view', end: true },
      { to: '/bookings', label: S.nav.bookings, cap: 'bookings.view' },
      { to: '/support', label: S.nav.support, cap: 'support.view', badge: waiting },
      { to: '/partners', label: S.nav.partners, cap: 'partners.view' },
      { to: '/diet', label: S.nav.diet, cap: 'diet.view' },
    ]],
    [S.sections.money, [
      { to: '/refunds', label: S.nav.refunds, cap: 'refunds.view' },
      { to: '/settlements', label: S.nav.settlements, cap: 'settlements.view' },
    ]],
    [S.sections.platform, [
      { to: '/users', label: S.nav.users, cap: 'users.manage' },
      { to: '/settings', label: S.nav.settings, cap: 'settings.view' },
      { to: '/audit', label: S.nav.audit, cap: 'audit.view' },
    ]],
  ];
  return (
    <div className="shell">
      <a href="#main" className="sr-only">Skip to content</a>
      <nav className="sidebar" aria-label="Main">
        <div className="brand">
          <svg aria-hidden="true" width="30" height="30" viewBox="0 0 36 36"><rect width="36" height="36" rx="11" fill="#FFFFFF" /><path d="M18 9v18M9 18h18" stroke="#2460FF" strokeWidth="5" strokeLinecap="round" /></svg>
          Admin
        </div>
        {groups.map(([title, items]) => {
          const visible = items.filter((i) => can(i.cap));
          if (!visible.length) return null;
          return (
            <div key={title} className="col" style={{ gap: 4 }}>
              <div className="nav-section">{title}</div>
              {visible.map((i) => (
                <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
                  {i.label}
                  {!!i.badge && <span className="nav-badge" aria-label={`${i.badge} waiting`}>{i.badge}</span>}
                </NavLink>
              ))}
            </div>
          );
        })}
        <div className="me-card">
          <div>{user?.name}<br /><span style={{ color: '#C9D6F7' }}>{ROLE_LABEL[user?.role as UhRole]}{MOCK ? ' · mock data' : ''}</span></div>
          <button onClick={() => void signOut()}>{S.common.signOut}</button>
        </div>
      </nav>
      <div className={`topbar ${busy ? 'on' : ''}`} aria-hidden="true" />
      <div role="status" aria-live="polite" className="sr-only">{busy ? 'Loading…' : ''}</div>
      <main id="main" className="main" tabIndex={-1} aria-busy={busy}>
        <Outlet />
      </main>
    </div>
  );
}
