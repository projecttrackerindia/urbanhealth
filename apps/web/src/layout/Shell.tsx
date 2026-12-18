import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '@/auth';
import { ROLE_LABEL } from '@/lib/roles';
import { S } from '@/strings';
import { PageSkeleton } from '@/components/ui';

export type NavItem = { to: string; label: string; end?: boolean; badge?: ReactNode };

export const Logo = ({ size = 30 }: { size?: number }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 36 36"><rect width="36" height="36" rx="11" fill="#FFFFFF" /><path d="M18 9v18M9 18h18" stroke="#1F5BFF" strokeWidth="5" strokeLinecap="round" /></svg>
);

export function Shell({ title, nav, compact }: { title: string; nav: NavItem[]; compact?: boolean }) {
  const { user, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  return (
    <div className={`shell ${compact ? 'compact' : ''} ${open ? 'nav-open' : ''}`}>
      <a href="#main" className="sr-only">Skip to content</a>
      <div className="mobile-top">
        <span className="row strong"><Logo size={26} />{title}</span>
        <button aria-expanded={open} aria-controls="sidebar" onClick={() => setOpen((o) => !o)}>{open ? '✕' : S.common.menu}</button>
      </div>
      <nav id="sidebar" className="sidebar" aria-label={title}>
        <div className="brand"><Logo />{title}</div>
        {nav.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
            <span>{n.label}</span>{n.badge}
          </NavLink>
        ))}
        <div className="who">
          <div>{user?.name}<br /><span className="sub">{user ? ROLE_LABEL[user.role] : ''}{user?.hospitalName ? ` · ${user.hospitalName}` : ''}</span></div>
          <button onClick={() => void signOut()}>{S.common.signOut}</button>
        </div>
      </nav>
      <main id="main" className="main" tabIndex={-1}><Suspense fallback={<PageSkeleton />}><Outlet /></Suspense></main>
    </div>
  );
}
