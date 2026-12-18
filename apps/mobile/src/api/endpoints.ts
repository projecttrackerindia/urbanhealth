// One typed function per contract route (§7). Paths are relative to /v1.
import type { ApiClient } from './client';
import type * as T from './types';

export function makeEndpoints(c: ApiClient) {
  const enc = encodeURIComponent;
  return {
    auth: {
      sendOtp: (b: T.OtpSendReq) => c.post<T.OtpSendRes>('/auth/otp/send', b, { auth: false }),
      verifyOtp: (b: T.OtpVerifyReq) => c.post<T.OtpVerifyRes>('/auth/otp/verify', b, { auth: false }),
      logout: (refresh: string) => c.post<{ ok: true }>('/auth/logout', { refresh }),
    },
    me: {
      get: () => c.get<T.User>('/me'),
      patch: (b: T.MePatch) => c.patch<T.User>('/me', b),
      consents: () => c.get<T.Consents>('/me/consents'),
      setConsents: (b: T.Consents) => c.put<T.Consents>('/me/consents', b),
      deleteAccount: () => c.del<T.DeleteMeRes>('/me'),
    },
    patients: {
      list: () => c.get<T.Page<T.Patient>>('/patients'),
      create: (b: T.PatientInput) => c.post<T.Patient>('/patients', b),
      update: (id: string, b: Partial<T.PatientInput>) => c.patch<T.Patient>(`/patients/${enc(id)}`, b),
      remove: (id: string) => c.del<{ ok: true }>(`/patients/${enc(id)}`),
    },
    addresses: {
      list: () => c.get<T.Page<T.Address>>('/addresses'),
      create: (b: T.AddressInput) => c.post<T.Address>('/addresses', b),
      update: (id: string, b: Partial<T.AddressInput>) => c.patch<T.Address>(`/addresses/${enc(id)}`, b),
      remove: (id: string) => c.del<{ ok: true }>(`/addresses/${enc(id)}`),
    },
    home: () => c.get<T.HomeRes>('/home'),
    search: (p: T.SearchParams) => c.get<T.SearchRes>('/search', p),
    specialties: () => c.get<T.Page<T.Specialty>>('/specialties'),
    providers: {
      get: (id: string) => c.get<T.Provider>(`/providers/${enc(id)}`),
      slots: (id: string, date: string, mode: 'clinic' | 'video') => c.get<T.SlotsRes>(`/providers/${enc(id)}/slots`, { date, mode }),
    },
    labs: {
      tests: (q?: string, cursor?: string) => c.get<T.Page<T.LabTest>>('/labs/tests', { q, cursor }),
      slots: (testId: string, date: string, mode: 'home' | 'lab_visit', pincode?: string) =>
        c.get<T.SlotsRes>(`/labs/tests/${enc(testId)}/slots`, { date, mode, pincode }),
    },
    bookings: {
      quote: (b: T.QuoteReq) => c.post<T.QuoteRes>('/bookings/quote', b),
      create: (b: T.CreateBookingReq, idempotencyKey?: string) => c.post<T.CreateBookingRes>('/bookings', b, { idempotencyKey }),
      list: (status: 'upcoming' | 'past', cursor?: string) => c.get<T.Page<T.BookingSummary>>('/bookings', { status, cursor }),
      get: (id: string) => c.get<T.Booking>(`/bookings/${enc(id)}`),
      cancelPreview: (id: string, reason = '') => c.post<T.CancelPreviewRes>(`/bookings/${enc(id)}/cancel`, { reason }, { query: { preview: 1 } }),
      cancel: (id: string, b: T.CancelReq) => c.post<T.CancelRes>(`/bookings/${enc(id)}/cancel`, b),
      reschedule: (id: string, b: T.RescheduleReq) => c.post<T.RescheduleRes>(`/bookings/${enc(id)}/reschedule`, b),
      review: (id: string, b: T.ReviewReq) => c.post<{ ok: true }>(`/bookings/${enc(id)}/review`, b),
      videoToken: (id: string) => c.get<T.VideoTokenRes>(`/bookings/${enc(id)}/video-token`),
    },
    payments: {
      testComplete: (b: T.TestPaymentCompleteReq) => c.post<T.TestPaymentCompleteRes>('/payments/test/complete', b),
    },
    reports: {
      list: (patientId?: string) => c.get<T.Page<T.ReportItem>>('/reports', { patientId }),
      file: (id: string) => c.get<T.FileUrlRes>(`/reports/${enc(id)}/file`),
    },
    prescriptions: { get: (id: string) => c.get<T.Prescription>(`/prescriptions/${enc(id)}`) },
    notifications: {
      list: (cursor?: string) => c.get<T.Page<T.AppNotification>>('/notifications', { cursor }),
      read: (b: T.ReadNotificationsReq) => c.post<{ ok: true }>('/notifications/read', b),
    },
    devices: { register: (b: T.DeviceReq) => c.post<{ ok: true }>('/devices', b) },
    diet: {
      preferences: () => c.get<T.DietPreference | null>('/diet/preferences'),
      setPreferences: (b: T.DietPreference) => c.put<T.DietPreference>('/diet/preferences', b),
      plan: () => c.get<T.DietPlanRes>('/diet/plan'),
      videos: (q?: string, tag?: string) => c.get<T.Page<T.DietVideo>>('/diet/videos', { q, tag }),
      video: (id: string) => c.get<T.DietVideo>(`/diet/videos/${enc(id)}`),
    },
    support: {
      create: (b: T.NewThreadReq) => c.post<T.SupportThread>('/support/threads', b),
      get: (id: string) => c.get<T.SupportThread>(`/support/threads/${enc(id)}`),
      send: (id: string, b: T.NewMessageReq) => c.post<T.SupportThread>(`/support/threads/${enc(id)}/messages`, b),
    },
  };
}
export type Endpoints = ReturnType<typeof makeEndpoints>;
