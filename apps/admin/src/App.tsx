import { Suspense, lazy, type ComponentType, type ReactNode } from 'react';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import type { Capability } from '@/lib/perm';
import { Layout } from '@/ui/Layout';
import { Card, Empty, Skeleton } from '@/ui/basics';
import { S } from '@/strings';
import { SignIn } from '@/pages/SignIn';
import { Live } from '@/pages/Live';

// Route-level code splitting; Live and SignIn load eagerly as entry screens.
const named = <K extends string>(p: Promise<Record<K, ComponentType>>, k: K) => p.then((m) => ({ default: m[k] }));
const Bookings = lazy(() => named(import('@/pages/Bookings'), 'Bookings'));
const BookingDetail = lazy(() => named(import('@/pages/BookingDetail'), 'BookingDetail'));
const Support = lazy(() => named(import('@/pages/Support'), 'Support'));
const Partners = lazy(() => named(import('@/pages/Partners'), 'Partners'));
const PartnerDetail = lazy(() => named(import('@/pages/Partners'), 'PartnerDetail'));
const Settlements = lazy(() => named(import('@/pages/Settlements'), 'Settlements'));
const Refunds = lazy(() => named(import('@/pages/Refunds'), 'Refunds'));
const Diet = lazy(() => named(import('@/pages/Diet'), 'Diet'));
const Users = lazy(() => named(import('@/pages/Users'), 'Users'));
const Settings = lazy(() => named(import('@/pages/Settings'), 'Settings'));
const Audit = lazy(() => named(import('@/pages/Audit'), 'Audit'));

function Guard({ cap, children }: { cap: Capability; children: ReactNode }) {
  const { can } = useAuth();
  if (!can(cap)) return <Card><Empty heading={1} title={S.forbidden.title} body={S.forbidden.body} action={<Link className="btn sm" to="/">Go to live operations</Link>} /></Card>;
  return <Suspense fallback={<div className="col" role="status" aria-label="Loading"><Skeleton h={28} w="30%" /><Skeleton h={200} /></div>}>{children}</Suspense>;
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const loc = useLocation();
  if (status === 'loading') return <div style={{ padding: 40, display: 'grid', gap: 12, maxWidth: 480 }} role="status" aria-label="Loading"><Skeleton h={28} w="50%" /><Skeleton h={16} /><Skeleton h={16} w="80%" /></div>;
  if (status === 'signedOut') return <Navigate to="/sign-in" replace state={{ from: loc.pathname + loc.search }} />;
  return <>{children}</>;
}

export function App() {
  const { status } = useAuth();
  return (
    <Routes>
      <Route path="/sign-in" element={status === 'signedIn' ? <Navigate to="/" replace /> : <SignIn />} />
      <Route element={<RequireAuth><Layout /></RequireAuth>}>
        <Route index element={<Guard cap="live.view"><Live /></Guard>} />
        <Route path="bookings" element={<Guard cap="bookings.view"><Bookings /></Guard>} />
        <Route path="bookings/:id" element={<Guard cap="bookings.view"><BookingDetail /></Guard>} />
        <Route path="support" element={<Guard cap="support.view"><Support /></Guard>} />
        <Route path="partners" element={<Guard cap="partners.view"><Partners /></Guard>} />
        <Route path="partners/:id" element={<Guard cap="partners.view"><PartnerDetail /></Guard>} />
        <Route path="settlements" element={<Guard cap="settlements.view"><Settlements /></Guard>} />
        <Route path="refunds" element={<Guard cap="refunds.view"><Refunds /></Guard>} />
        <Route path="diet" element={<Guard cap="diet.view"><Diet /></Guard>} />
        <Route path="users" element={<Guard cap="users.manage"><Users /></Guard>} />
        <Route path="settings" element={<Guard cap="settings.view"><Settings /></Guard>} />
        <Route path="audit" element={<Guard cap="audit.view"><Audit /></Guard>} />
        <Route path="*" element={<Card><Empty heading={1} title={S.notFound.title} body={S.notFound.body} action={<Link className="btn sm" to="/">Go to live operations</Link>} /></Card>} />
      </Route>
    </Routes>
  );
}
