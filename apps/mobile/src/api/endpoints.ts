// One typed function per API route the app uses. Paths, query names and bodies follow services/api/openapi.json;
// responses are mapped from wire types (./wire.ts) to view models (./types.ts) by ./adapt.ts.
import type { ApiClient } from './client';
import * as A from './adapt';
import type * as T from './types';
import type * as W from './wire';

/** View sort → API sort. The API has one ascending `fee` sort. */
export const toWireSort = (s?: T.SearchSort): W.WSearchSort | undefined => s;

export function makeEndpoints(c: ApiClient) {
  const enc = encodeURIComponent;
  // Booking lists (and /home) carry labTestIds but not test names; resolve them once per session.
  const labCache = new Map<string, Promise<T.LabTest | null>>();
  const labTestById = (id: string) => {
    if (!labCache.has(id)) labCache.set(id, c.get<W.WLabTest>(`/labs/tests/${enc(id)}`).then(A.labTest).catch(() => { labCache.delete(id); return null; }));
    return labCache.get(id)!;
  };
  const enrich = async (wb: W.WBooking): Promise<T.BookingSummary> => {
    const s = A.bookingSummary(wb);
    if (wb.type !== 'lab' || !wb.labTestIds.length) return s;
    const tests = (await Promise.all(wb.labTestIds.map(labTestById))).filter((x): x is T.LabTest => !!x);
    if (tests.length !== wb.labTestIds.length) return s;
    return { ...s, title: tests.map((x) => x.name).join(', '), fastingHours: Math.max(0, ...tests.map((x) => x.fastingHours)) };
  };
  const search = async (p: T.SearchParams) => A.search(await c.get<W.WSearch>('/search', { ...p, sort: toWireSort(p.sort) }), p.mode);
  const bookingGet = async (id: string): Promise<T.Booking> => {
    const b = await c.get<W.WBookingDetail>(`/bookings/${enc(id)}`);
    // Lab detail needs fasting/home-collection info, which lives on the test, not the booking.
    let labTests: T.LabTest[] | undefined;
    if (b.labTestIds.length) {
      labTests = await Promise.all(b.labTestIds.map(labTestById)).then((xs) => (xs.every(Boolean) ? (xs as T.LabTest[]) : undefined));
    }
    return A.bookingDetail(b, { labTests, fastingHours: labTests ? Math.max(0, ...labTests.map((x) => x.fastingHours)) : null });
  };
  const dietPrefs = async () => {
    const r = await c.get<{ preferences: W.WDietPref | null }>('/diet/preferences');
    return r.preferences ? A.dietPref(r.preferences) : null;
  };

  return {
    auth: {
      sendOtp: async (b: T.OtpSendReq) => A.otpSend(await c.post<W.WOtpSend>('/auth/otp/send', b, { auth: false })),
      verifyOtp: async (b: T.OtpVerifyReq) => A.auth(await c.post<W.WAuth>('/auth/otp/verify', b, { auth: false })),
      logout: (refresh: string) => c.post<{ ok: true }>('/auth/logout', { refresh }, { auth: false }),
    },
    me: {
      get: async () => A.user(await c.get<W.WUser>('/me')),
      patch: async (b: T.MePatch) => A.user(await c.patch<W.WUser>('/me', A.dropNulls(b))),
      consents: async () => A.consents(await c.get<W.WConsents>('/me/consents')),
      setConsents: async (b: T.Consents) => A.consents(await c.put<W.WConsents>('/me/consents', A.consentsBody(b))),
      deleteAccount: () => c.del<T.DeleteMeRes>('/me'),
      hospitalAccess: async () => { const r = await c.get<W.WPage<W.WHospitalAccess>>('/me/hospital-access'); return { items: r.items.map(A.hospitalAccess), nextCursor: r.nextCursor }; },
      revokeHospitalAccess: (id: string) => c.del<{ ok: true }>(`/me/hospital-access/${enc(id)}`),
    },
    patients: {
      list: async (): Promise<T.Page<T.Patient>> => { const r = await c.get<W.WPage<W.WPatient>>('/patients'); return { items: r.items.map(A.patient), nextCursor: r.nextCursor }; },
      create: async (b: T.PatientInput) => A.patient(await c.post<W.WPatient>('/patients', A.dropNulls(b))),
      update: async (id: string, b: Partial<T.PatientInput>) => A.patient(await c.patch<W.WPatient>(`/patients/${enc(id)}`, A.dropNulls(b))),
      remove: (id: string) => c.del<{ ok: true }>(`/patients/${enc(id)}`),
    },
    addresses: {
      list: async (): Promise<T.Page<T.Address>> => { const r = await c.get<W.WPage<W.WAddress>>('/addresses'); return { items: r.items.map(A.address), nextCursor: r.nextCursor }; },
      create: async (b: T.AddressInput) => A.address(await c.post<W.WAddress>('/addresses', A.dropNulls(b))),
      update: async (id: string, b: Partial<T.AddressInput>) => A.address(await c.patch<W.WAddress>(`/addresses/${enc(id)}`, A.dropNulls(b))),
      remove: (id: string) => c.del<{ ok: true }>(`/addresses/${enc(id)}`),
    },
    home: async (): Promise<T.HomeRes> => {
      const h = await c.get<W.WHome>('/home');
      return { greetingName: h.greetingName, upcoming: h.upcoming ? await enrich(h.upcoming) : null, specialties: h.specialties, dietCard: { hasPreferences: h.dietCard.hasPreferences }, unreadNotifications: h.unreadNotifications };
    },
    search,
    specialties: () => c.get<T.Page<T.Specialty>>('/specialties'),
    providers: {
      get: async (id: string) => A.provider(await c.get<W.WProvider>(`/providers/${enc(id)}`)),
      slots: async (id: string, date: string, mode: 'clinic' | 'video') => A.slots(await c.get<W.WSlots>(`/providers/${enc(id)}/slots`, { date, mode })),
    },
    labs: {
      tests: async (q?: string, cursor?: string): Promise<T.Page<T.LabTest>> => {
        const r = await c.get<W.WPage<W.WLabTest | W.WLabHit>>('/labs/tests', { q, cursor, limit: 50 });
        return { items: r.items.map(A.labTest), nextCursor: r.nextCursor };
      },
      test: async (id: string) => { const x = await labTestById(id); if (!x) throw new Error('Lab test not found'); return x; },
      slots: async (testId: string, date: string, mode: 'home' | 'lab_visit', pincode?: string) => A.slots(await c.get<W.WSlots>(`/labs/tests/${enc(testId)}/slots`, { date, mode, pincode })),
    },
    bookings: {
      quote: async (b: T.QuoteReq) => A.quote(await c.post<W.WQuote>('/bookings/quote', A.bookingBody(b))),
      create: async (b: T.CreateBookingReq, idempotencyKey?: string): Promise<T.CreateBookingRes> => {
        const r = await c.post<W.WBookingCreate>('/bookings', A.bookingBody(b), { idempotencyKey });
        return { booking: A.bookingSummary(r.booking), payment: r.payment ? A.paymentOrder(r.payment) : null };
      },
      list: async (status: 'upcoming' | 'past', cursor?: string): Promise<T.Page<T.BookingSummary>> => {
        const r = await c.get<W.WPage<W.WBooking>>('/bookings', { status, cursor });
        return { items: await Promise.all(r.items.map(enrich)), nextCursor: r.nextCursor };
      },
      get: bookingGet,
      cancelPreview: async (id: string) => A.refundPreview(await c.post<W.WCancelPreview>(`/bookings/${enc(id)}/cancel`, {}, { query: { preview: 1 } })),
      cancel: async (id: string, b: T.CancelReq): Promise<T.CancelRes> => {
        const r = await c.post<W.WCancel>(`/bookings/${enc(id)}/cancel`, b);
        return { booking: A.bookingSummary(r.booking), refundPaise: r.refundPaise };
      },
      reschedule: async (id: string, b: T.RescheduleReq): Promise<T.RescheduleRes> => ({ booking: A.bookingSummary((await c.post<{ booking: W.WBooking }>(`/bookings/${enc(id)}/reschedule`, b)).booking) }),
      review: (id: string, b: T.ReviewReq) => c.post<{ id: string; rating: number; text: string | null }>(`/bookings/${enc(id)}/review`, b),
      videoToken: async (id: string) => A.videoToken(await c.get<W.WVideoToken>(`/bookings/${enc(id)}/video-token`)),
    },
    payments: {
      /** Test mode: simulates Razorpay's webhook, then returns the updated booking. */
      testComplete: async (b: T.TestPaymentCompleteReq): Promise<T.TestPaymentCompleteRes> => {
        await c.post<W.WTestComplete>('/payments/test/complete', { bookingId: b.bookingId, outcome: b.outcome ?? 'captured', method: 'upi' });
        return { booking: await bookingGet(b.bookingId) };
      },
      verify: (b: T.PaymentVerifyReq) => c.post<{ ok: boolean }>('/payments/verify', b),
    },
    reports: {
      list: async (patientId?: string): Promise<T.Page<T.ReportItem>> => { const r = await c.get<W.WPage<W.WReport>>('/reports', { patientId }); return { items: r.items.map(A.report), nextCursor: r.nextCursor }; },
      file: async (id: string): Promise<T.FileUrlRes> => { const r = await c.get<W.WFileUrl>(`/reports/${enc(id)}/file`); return { url: r.url, expiresAt: new Date(Date.now() + r.expiresInSec * 1000).toISOString() }; },
    },
    prescriptions: { get: async (id: string) => A.prescription(await c.get<W.WPrescription>(`/prescriptions/${enc(id)}`)) },
    notifications: {
      list: async (cursor?: string): Promise<T.Page<T.AppNotification> & { unread: number }> => {
        const r = await c.get<W.WNotifications>('/notifications', { cursor });
        return { items: r.items.map(A.notification), nextCursor: r.nextCursor, unread: r.unread };
      },
      read: (b: T.ReadNotificationsReq) => c.post<{ ok: true }>('/notifications/read', b),
    },
    devices: { register: (b: T.DeviceReq) => c.post<{ ok: true }>('/devices', b) },
    diet: {
      preferences: dietPrefs,
      setPreferences: async (b: T.DietPreference) => A.dietPref((await c.put<{ preferences: W.WDietPref }>('/diet/preferences', b)).preferences),
      /** Composite: dietitian plan (if any) + matching videos + a dietitian to book. */
      plan: async (): Promise<T.DietPlanRes> => {
        const preference = await dietPrefs();
        const [plan, videos, dietitians] = await Promise.all([
          c.get<{ plan: W.WDietPlan | null }>('/diet/plan').then((r) => r.plan),
          c.get<W.WPage<W.WDietVideo>>('/diet/videos', { tag: preference?.type, limit: 50 }).then((r) => r.items),
          search({ type: 'diet', limit: 1 }).catch(() => null),
        ]);
        const first = dietitians?.items[0];
        return A.dietWeek({ preference, plan, videos, dietitian: first?.kind === 'provider' ? first.provider : null });
      },
      videos: async (q?: string, tag?: string): Promise<T.Page<T.DietVideo>> => { const r = await c.get<W.WPage<W.WDietVideo>>('/diet/videos', { q, tag }); return { items: r.items.map(A.dietVideo), nextCursor: r.nextCursor }; },
      video: async (id: string) => A.dietVideo(await c.get<W.WDietVideo>(`/diet/videos/${enc(id)}`)),
    },
    support: {
      /** The API creates a thread with the first message. */
      create: async (b: T.NewThreadReq) => A.thread(await c.post<W.WThread>('/support/threads', b)),
      get: async (id: string) => A.thread(await c.get<W.WThread>(`/support/threads/${enc(id)}`)),
      send: async (id: string, b: T.NewMessageReq) => {
        const r = await c.post<W.WThreadReply>(`/support/threads/${enc(id)}/messages`, b);
        return A.thread(r.thread);
      },
    },
  };
}
export type Endpoints = ReturnType<typeof makeEndpoints>;
