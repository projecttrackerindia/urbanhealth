import { lazy, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createBrowserRouter, Navigate, RouterProvider, type RouteObject } from 'react-router-dom';
import { isApiError } from '@/api/http';
import { AuthProvider, useAuth } from '@/auth';
import { ToastProvider } from '@/components/toast';
import { PageSkeleton } from '@/components/ui';
import { RequireRole } from '@/layout/guards';
import { Shell, type NavItem } from '@/layout/Shell';
import { AREA_ROLES, homeFor } from '@/lib/roles';
import { S } from '@/strings';
import { NotFound, Forbidden } from '@/pages/Forbidden';
import { SignIn } from '@/pages/SignIn';
const HospitalDashboard = lazy(() => import('@/pages/hospital/Dashboard').then((m) => ({ default: m.HospitalDashboard })));
const Onboarding = lazy(() => import('@/pages/hospital/Onboarding').then((m) => ({ default: m.Onboarding })));
const Doctors = lazy(() => import('@/pages/hospital/Doctors').then((m) => ({ default: m.Doctors })));
const Schedule = lazy(() => import('@/pages/hospital/Schedule').then((m) => ({ default: m.Schedule })));
const LabTests = lazy(() => import('@/pages/hospital/LabTests').then((m) => ({ default: m.LabTests })));
const Staff = lazy(() => import('@/pages/hospital/Staff').then((m) => ({ default: m.Staff })));
const HospitalBookings = lazy(() => import('@/pages/hospital/Bookings').then((m) => ({ default: m.HospitalBookings })));
const Payouts = lazy(() => import('@/pages/hospital/Payouts').then((m) => ({ default: m.Payouts })));
const DeskCalendar = lazy(() => import('@/pages/desk/DeskCalendar').then((m) => ({ default: m.DeskCalendar })));
const DeskPatients = lazy(() => import('@/pages/desk/DeskPatients').then((m) => ({ default: m.DeskPatients })));
const DeskBilling = lazy(() => import('@/pages/desk/DeskBilling').then((m) => ({ default: m.DeskBilling })));
const DeskQueue = lazy(() => import('@/pages/desk/DeskQueue').then((m) => ({ default: m.DeskQueue })));
const DoctorQueue = lazy(() => import('@/pages/doctor/DoctorQueue').then((m) => ({ default: m.DoctorQueue })));
const Consult = lazy(() => import('@/pages/doctor/Consult').then((m) => ({ default: m.Consult })));
const DoctorLeave = lazy(() => import('@/pages/doctor/DoctorLeave').then((m) => ({ default: m.DoctorLeave })));
const LabBoard = lazy(() => import('@/pages/lab/LabBoard').then((m) => ({ default: m.LabBoard })));
const Collector = lazy(() => import('@/pages/lab/Collector').then((m) => ({ default: m.Collector })));

const N = S.nav;
const hospitalNav: NavItem[] = [
  { to: '/hospital', label: N.hospital.dashboard, end: true }, { to: '/hospital/onboarding', label: N.hospital.onboarding },
  { to: '/hospital/doctors', label: N.hospital.doctors }, { to: '/hospital/schedule', label: N.hospital.schedule },
  { to: '/hospital/bookings', label: N.hospital.bookings }, { to: '/hospital/lab-tests', label: N.hospital.lab },
  { to: '/hospital/staff', label: N.hospital.staff }, { to: '/hospital/payouts', label: N.hospital.payouts },
  { to: '/desk', label: N.hospital.desk }, { to: '/lab', label: N.hospital.labBoard },
];
const deskNav: NavItem[] = [{ to: '/desk', label: N.desk.today, end: true }, { to: '/desk/calendar', label: N.desk.calendar }, { to: '/desk/patients', label: N.desk.patients }, { to: '/desk/billing', label: N.desk.billing }];
const adminDeskNav: NavItem[] = [{ to: '/hospital', label: '‹ Hospital portal', end: true }, ...deskNav];
const doctorNav: NavItem[] = [{ to: '/doctor', label: N.doctor.queue, end: true }, { to: '/doctor/leave', label: N.doctor.leave }];
const labNav: NavItem[] = [{ to: '/lab', label: N.lab.board, end: true }];
const collectorNav: NavItem[] = [{ to: '/lab/collector', label: N.lab.collector, end: true }];

function Home() {
  const { status, role } = useAuth();
  if (status === 'loading') return <div className="main"><PageSkeleton /></div>;
  if (status === 'signed_out') return <Navigate to="/signin" replace />;
  return <Navigate to={homeFor(role)} replace />;
}
function DeskShell() { const { role } = useAuth(); return <Shell title={N.desk.title} nav={role === 'hospital_admin' ? adminDeskNav : deskNav} />; }
function LabShell() { const { role } = useAuth(); return <Shell title={N.lab.title} nav={role === 'hospital_admin' ? hospitalNav : labNav} />; }
function CollectorShell() { return <Shell compact title={N.lab.collector} nav={collectorNav} />; }

export const routes: RouteObject[] = [
  { path: '/', element: <Home /> },
  { path: '/signin', element: <SignIn /> },
  { path: '/403', element: <Forbidden /> },
  {
    path: '/hospital', element: <RequireRole roles={AREA_ROLES.hospital}><Shell title={N.hospital.title} nav={hospitalNav} /></RequireRole>,
    children: [
      { index: true, element: <HospitalDashboard /> }, { path: 'onboarding', element: <Onboarding /> }, { path: 'doctors', element: <Doctors /> },
      { path: 'schedule', element: <Schedule /> }, { path: 'lab-tests', element: <LabTests /> }, { path: 'staff', element: <Staff /> },
      { path: 'bookings', element: <HospitalBookings /> }, { path: 'payouts', element: <Payouts /> },
    ],
  },
  { path: '/desk', element: <RequireRole roles={AREA_ROLES.desk}><DeskShell /></RequireRole>, children: [{ index: true, element: <DeskQueue /> }, { path: 'calendar', element: <DeskCalendar /> }, { path: 'patients', element: <DeskPatients /> }, { path: 'billing', element: <DeskBilling /> }] },
  {
    path: '/doctor', element: <RequireRole roles={AREA_ROLES.doctor}><Shell compact title={N.doctor.title} nav={doctorNav} /></RequireRole>,
    children: [{ index: true, element: <DoctorQueue /> }, { path: 'consult/:id', element: <Consult /> }, { path: 'leave', element: <DoctorLeave /> }],
  },
  { path: '/lab/collector', element: <RequireRole roles={AREA_ROLES.collector}><CollectorShell /></RequireRole>, children: [{ index: true, element: <Collector /> }] },
  { path: '/lab', element: <RequireRole roles={AREA_ROLES.lab}><LabShell /></RequireRole>, children: [{ index: true, element: <LabBoard /> }] },
  { path: '*', element: <NotFound /> },
];

export function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { staleTime: 15_000, refetchOnWindowFocus: false, retry: (n, e) => !(isApiError(e) && e.status < 500) && n < 2 },
      mutations: { retry: false },
    },
  });
}

export function Providers({ children, client }: { children: React.ReactNode; client?: QueryClient }) {
  const [qc] = useState(() => client ?? makeQueryClient());
  return <QueryClientProvider client={qc}><ToastProvider><AuthProvider>{children}</AuthProvider></ToastProvider></QueryClientProvider>;
}

export default function App() {
  const [router] = useState(() => createBrowserRouter(routes));
  return <Providers><RouterProvider router={router} /></Providers>;
}
