// TanStack Query hooks. Query keys are centralised so mutations can invalidate precisely.
import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { TERMINAL } from '@uh/shared';
import { api } from './index';
import type { HospitalSummary, QuoteReq, SearchParams } from './types';

export const qk = {
  home: ['home'] as const,
  me: ['me'] as const,
  consents: ['consents'] as const,
  patients: ['patients'] as const,
  addresses: ['addresses'] as const,
  specialties: ['specialties'] as const,
  search: (p: SearchParams) => ['search', p] as const,
  provider: (id: string) => ['provider', id] as const,
  providerSlots: (id: string, date: string, mode: string) => ['provider', id, 'slots', date, mode] as const,
  labTests: (q: string) => ['labTests', q] as const,
  labSlots: (id: string, date: string, mode: string, pin?: string) => ['labSlots', id, date, mode, pin] as const,
  quote: (b: QuoteReq | null) => ['quote', b] as const,
  bookings: (s: 'upcoming' | 'past') => ['bookings', s] as const,
  booking: (id: string) => ['booking', id] as const,
  cancelPreview: (id: string) => ['booking', id, 'cancelPreview'] as const,
  prescription: (id: string) => ['prescription', id] as const,
  reports: (patientId?: string) => ['reports', patientId ?? 'all'] as const,
  notifications: ['notifications'] as const,
  dietPrefs: ['diet', 'prefs'] as const,
  dietPlan: ['diet', 'plan'] as const,
  dietVideo: (id: string) => ['diet', 'video', id] as const,
  thread: (id: string) => ['support', id] as const,
};

export const useHome = () => useQuery({ queryKey: qk.home, queryFn: api.home });
export const useMe = () => useQuery({ queryKey: qk.me, queryFn: api.me.get });
export const useConsents = () => useQuery({ queryKey: qk.consents, queryFn: api.me.consents });
export const usePatients = () => useQuery({ queryKey: qk.patients, queryFn: api.patients.list, select: (d) => d.items });
export const useAddresses = () => useQuery({ queryKey: qk.addresses, queryFn: api.addresses.list, select: (d) => d.items });
export const useSpecialties = () => useQuery({ queryKey: qk.specialties, queryFn: api.specialties, select: (d) => d.items, staleTime: 3_600_000 });

export function useSearch(p: SearchParams) {
  return useInfiniteQuery({
    queryKey: qk.search(p),
    queryFn: ({ pageParam }) => api.search({ ...p, cursor: pageParam ?? undefined, limit: 8 }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: keepPreviousData,
  });
}

export const useProvider = (id: string) => useQuery({ queryKey: qk.provider(id), queryFn: () => api.providers.get(id), enabled: !!id });
export const useProviderSlots = (id: string, date: string, mode: 'clinic' | 'video', enabled = true) =>
  useQuery({ queryKey: qk.providerSlots(id, date, mode), queryFn: () => api.providers.slots(id, date, mode), enabled: !!id && !!date && enabled, staleTime: 30_000 });
export const useLabTests = (q: string) => useQuery({ queryKey: qk.labTests(q), queryFn: () => api.labs.tests(q || undefined), select: (d) => d.items, placeholderData: keepPreviousData });
export const useLabSlots = (testId: string | undefined, date: string, mode: 'home' | 'lab_visit', pincode?: string) =>
  useQuery({ queryKey: qk.labSlots(testId ?? '', date, mode, pincode), queryFn: () => api.labs.slots(testId!, date, mode, pincode), enabled: !!testId, staleTime: 30_000 });
export const useQuote = (b: QuoteReq | null) => useQuery({ queryKey: qk.quote(b), queryFn: () => api.bookings.quote(b!), enabled: !!b });

export function useBookings(status: 'upcoming' | 'past') {
  return useInfiniteQuery({
    queryKey: qk.bookings(status),
    queryFn: ({ pageParam }) => api.bookings.list(status, pageParam ?? undefined),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
}

/** Booking detail, polled while the booking is live so the timeline updates. */
export function useBooking(id: string) {
  return useQuery({
    queryKey: qk.booking(id),
    queryFn: () => api.bookings.get(id),
    enabled: !!id,
    refetchInterval: (q) => (q.state.data && !TERMINAL.includes(q.state.data.status) ? 10_000 : false),
  });
}
export const useCancelPreview = (id: string, enabled: boolean) => useQuery({ queryKey: qk.cancelPreview(id), queryFn: () => api.bookings.cancelPreview(id), enabled: enabled && !!id, staleTime: 0, refetchInterval: enabled ? 60_000 : false });
export const usePrescription = (id: string) => useQuery({ queryKey: qk.prescription(id), queryFn: () => api.prescriptions.get(id), enabled: !!id });
export const useReports = (patientId?: string) => useQuery({ queryKey: qk.reports(patientId), queryFn: () => api.reports.list(patientId), select: (d) => d.items });
export const useNotifications = () => useQuery({ queryKey: qk.notifications, queryFn: () => api.notifications.list(), select: (d) => d.items });
export const useDietPrefs = () => useQuery({ queryKey: qk.dietPrefs, queryFn: api.diet.preferences });
export const useDietPlan = (enabled = true) => useQuery({ queryKey: qk.dietPlan, queryFn: api.diet.plan, enabled });
export const useDietVideo = (id: string) => useQuery({ queryKey: qk.dietVideo(id), queryFn: () => api.diet.video(id), enabled: !!id });
export const useThread = (id: string | null) => useQuery({ queryKey: qk.thread(id ?? ''), queryFn: () => api.support.get(id!), enabled: !!id, refetchInterval: 8_000 });

/** After any booking write: refresh lists, home and that booking. */
export function useInvalidateBookings() {
  const qc = useQueryClient();
  return (id?: string) => {
    qc.invalidateQueries({ queryKey: ['bookings'] });
    qc.invalidateQueries({ queryKey: qk.home });
    qc.invalidateQueries({ queryKey: qk.notifications });
    qc.invalidateQueries({ queryKey: ['reports'] });
    if (id) qc.invalidateQueries({ queryKey: qk.booking(id) });
  };
}

/** "Partner hospitals near you": /home has no hospital list, so it is derived from search results. */
export function useNearbyHospitals() {
  return useQuery({
    queryKey: ['nearbyHospitals'],
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const r = await api.search({ type: 'all', limit: 50 });
      const map = new Map<string, HospitalSummary>();
      for (const it of r.items) {
        const h = it.kind === 'provider' ? it.provider.hospital : it.kind === 'lab_test' ? { id: it.test.hospitalId, name: it.test.labName, area: '', city: '', distanceKm: null, type: 'lab' as const } : it.hospital;
        const cur = map.get(h.id) ?? { ...h, doctorCount: 0, hasLab: false, type: it.kind === 'lab_test' ? ('lab' as const) : ('hospital' as const) };
        if (it.kind === 'provider') { cur.doctorCount = (cur.doctorCount ?? 0) + 1; cur.type = 'hospital'; if (!cur.area) Object.assign(cur, { area: h.area, city: h.city }); }
        if (it.kind === 'lab_test') cur.hasLab = true;
        map.set(h.id, cur);
      }
      return [...map.values()].sort((a, b) => (a.distanceKm ?? 99) - (b.distanceKm ?? 99) || (b.doctorCount ?? 0) - (a.doctorCount ?? 0)).slice(0, 4);
    },
  });
}
export const useHospitalAccess = () => useQuery({ queryKey: ['hospitalAccess'], queryFn: api.me.hospitalAccess, select: (d) => d.items });
export const useLabTest = (id: string | undefined) => useQuery({ queryKey: ['labTest', id], queryFn: () => api.labs.test(id!), enabled: !!id, staleTime: 3_600_000 });
