import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import type { Role } from '@uh/shared';
import { useAuth } from '@/auth';
import { canAccess } from '@/lib/roles';
import { PageSkeleton } from '@/components/ui';
import { Forbidden } from '@/pages/Forbidden';

/** Signed-out → /signin?next=…; signed-in with a role not in `roles` (or unknown) → 403 page. */
export function RequireRole({ roles, children }: { roles: readonly Role[]; children: ReactNode }) {
  const { status, role } = useAuth();
  const loc = useLocation();
  if (status === 'loading') return <div className="main"><PageSkeleton /></div>;
  if (status === 'signed_out') return <Navigate to={`/signin?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  if (!canAccess(role, roles)) return <Forbidden />;
  return <>{children}</>;
}
