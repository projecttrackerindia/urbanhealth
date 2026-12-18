import { Link } from 'react-router-dom';
import { useAuth } from '@/auth';
import { homeFor, isUhRole } from '@/lib/roles';
import { Button } from '@/components/ui';
import { Logo } from '@/layout/Shell';
import { S } from '@/strings';

export function CenterPage({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 20, background: 'var(--sidebar-grad)' }}>
      <div className="card" style={{ maxWidth: 520, width: '100%', padding: 28, gap: 16 }}>{children}</div>
    </div>
  );
}

export function Forbidden() {
  const { role, signOut } = useAuth();
  const home = homeFor(role);
  return (
    <CenterPage>
      <div className="row"><span className="avatar" style={{ background: 'var(--bad-bg)', color: 'var(--bad-fg)' }}>403</span><h1 style={{ fontSize: 22 }}>{S.forbidden.title}</h1></div>
      <p className="muted" style={{ margin: 0, fontWeight: 600 }}>{isUhRole(role) ? S.auth.uhRole : S.forbidden.body}</p>
      <div className="row-wrap">
        {home !== '/403' && <Link className="btn primary" to={home}>{S.forbidden.home}</Link>}
        <Button variant="ghost" onClick={() => void signOut()}>{S.forbidden.signOut}</Button>
      </div>
    </CenterPage>
  );
}
export function NotFound() {
  return (
    <CenterPage>
      <div className="row"><Logo /><h1 style={{ fontSize: 22 }}>{S.notFound.title}</h1></div>
      <p className="muted" style={{ margin: 0 }}>{S.notFound.body}</p>
      <Link className="btn primary" to="/">{S.forbidden.home}</Link>
    </CenterPage>
  );
}
