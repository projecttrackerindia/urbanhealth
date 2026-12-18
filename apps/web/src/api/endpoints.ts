// One function per contract §7 route used by the partner + admin web.
import type { BookingStatus, Role } from '@uh/shared';
import { http, type Query } from './http';
import type * as T from './types';

const enc = encodeURIComponent;

export const auth = {
  sendOtp: (target: string, channel: T.OtpChannel) => http.post<T.OtpSendResult>('/auth/otp/send', { target, channel }),
  verifyOtp: (challengeId: string, code: string) => http.post<T.OtpVerifyResult>('/auth/otp/verify', { challengeId, code }),
  refresh: () => http.post<{ access: string }>('/auth/refresh'),
  logout: () => http.post<void>('/auth/logout'),
  me: () => http.get<T.User>('/me'),
  patchMe: (b: Partial<Pick<T.User, 'name' | 'email'>>) => http.patch<T.User>('/me', b),
};

export const catalog = {
  specialties: () => http.get<T.Specialty[]>('/specialties'),
  dietVideos: (q?: string) => http.get<T.Page<T.DietVideo>>('/diet/videos', { q, limit: 50 }),
  slots: (providerId: string, date: string, mode: 'clinic' | 'video') => http.get<T.Slot[]>(`/providers/${enc(providerId)}/slots`, { date, mode }),
};

export const hospital = {
  onboarding: () => http.get<T.OnboardingState>('/hospital/onboarding'),
  saveStep: (step: number, data: Record<string, unknown>, submit = false) => http.put<T.OnboardingState>(`/hospital/onboarding/${step}`, { data, submit }),
  presignDocument: (kind: T.DocumentKind, fileName: string, contentType: string) =>
    http.post<{ uploadUrl: string; fileKey: string }>('/hospital/documents/presign', { kind, fileName, contentType }),
  addDocument: (b: { kind: T.DocumentKind; fileKey: string; fileName: string; expiresAt?: string | null }) => http.post<T.PartnerDocument>('/hospital/documents', b),
  dashboard: () => http.get<T.HospitalDashboard>('/hospital/dashboard'),
  providers: (q?: Query) => http.get<T.Page<T.Provider>>('/hospital/providers', q),
  provider: (id: string) => http.get<T.Provider>(`/hospital/providers/${enc(id)}`),
  createProvider: (b: T.ProviderInput) => http.post<T.Provider>('/hospital/providers', b),
  updateProvider: (id: string, b: Partial<T.ProviderInput>) => http.patch<T.Provider>(`/hospital/providers/${enc(id)}`, b),
  deleteProvider: (id: string) => http.del<void>(`/hospital/providers/${enc(id)}`),
  schedule: (id: string) => http.get<{ blocks: T.ScheduleBlock[] }>(`/hospital/providers/${enc(id)}/schedule`),
  /** 409 `affected_bookings` (details.bookings) when the new week drops booked slots; `apply` cancels + refunds them. */
  putSchedule: (id: string, blocks: T.ScheduleBlock[], apply = false) =>
    http.put<{ blocks: T.ScheduleBlock[]; cancelled?: number }>(`/hospital/providers/${enc(id)}/schedule`, { blocks }, { query: apply ? { apply: 1 } : undefined }),
  leaves: (id: string) => http.get<T.Leave[]>(`/hospital/providers/${enc(id)}/leave`),
  /** Without apply: 409 `affected_bookings` if bookings fall inside. With apply=1: clinic-cancels, notifies on WhatsApp and refunds. */
  addLeave: (id: string, b: { from: string; to: string; reason: string }, apply = false) =>
    http.post<{ leave: T.Leave; cancelled: number }>(`/hospital/providers/${enc(id)}/leave`, b, { query: apply ? { apply: 1 } : undefined }),
  deleteLeave: (id: string, leaveId: string) => http.del<void>(`/hospital/providers/${enc(id)}/leave/${enc(leaveId)}`),
  labTests: (q?: Query) => http.get<T.Page<T.LabTest>>('/hospital/lab-tests', q),
  createLabTest: (b: T.LabTestInput) => http.post<T.LabTest>('/hospital/lab-tests', b),
  updateLabTest: (id: string, b: Partial<T.LabTestInput>) => http.patch<T.LabTest>(`/hospital/lab-tests/${enc(id)}`, b),
  deleteLabTest: (id: string) => http.del<void>(`/hospital/lab-tests/${enc(id)}`),
  staff: (q?: Query) => http.get<T.Page<T.Staff>>('/hospital/staff', q),
  inviteStaff: (b: { name: string; phone?: string; email?: string; role: Role }) => http.post<T.Staff>('/hospital/staff', b),
  setStaffStatus: (id: string, status: 'active' | 'disabled') => http.patch<T.Staff>(`/hospital/staff/${enc(id)}`, { status }),
  bookings: (q?: Query) => http.get<T.Page<T.Booking>>('/hospital/bookings', q),
  payouts: () => http.get<T.Payouts>('/hospital/payouts'),
  statementCsv: (settlementId: string) => http.csv(`/hospital/settlements/${enc(settlementId)}/statement.csv`),
};

export const desk = {
  queue: (q: { date: string; providerId?: string; q?: string }) => http.get<T.QueueResponse>('/desk/queue', q),
  /** Extension (see README): look up a customer by phone before a walk-in. 404 = new customer. */
  findPatients: (phone: string) => http.get<T.PatientBrief[]>('/desk/patients', { phone }),
  walkIn: (b: { phone: string; name?: string; patientId?: string; gender?: string; age?: number; providerId: string; startsAt: string; reason?: string }) =>
    http.post<T.Booking>('/desk/bookings', b),
  checkIn: (id: string, paidAtClinic?: { amountPaise: number; method: 'cash' | 'upi' | 'card' }) =>
    http.post<T.Booking>(`/desk/bookings/${enc(id)}/check-in`, paidAtClinic ? { paidAtClinic } : {}),
  noShow: (id: string) => http.post<T.Booking>(`/desk/bookings/${enc(id)}/no-show`),
  reschedule: (id: string, startsAt: string) => http.post<{ old: T.Booking; booking: T.Booking }>(`/desk/bookings/${enc(id)}/reschedule`, { startsAt }),
  /** Extension: checked_in → with_doctor by front desk (allowed by the shared table). */
  sendIn: (id: string) => http.post<T.Booking>(`/desk/bookings/${enc(id)}/send-in`),
};

export const doctor = {
  queue: (date: string) => http.get<T.Booking[]>('/doctor/queue', { date }),
  start: (id: string) => http.post<T.Booking>(`/doctor/bookings/${enc(id)}/start`),
  complete: (id: string) => http.post<T.Booking>(`/doctor/bookings/${enc(id)}/complete`),
  history: (patientId: string) => http.get<T.PatientHistory>(`/doctor/patients/${enc(patientId)}/history`),
  prescription: (id: string, b: T.PrescriptionInput) => http.post<T.Prescription>(`/doctor/bookings/${enc(id)}/prescription`, b),
  dietPlan: (id: string, b: T.DietPlanInput) => http.post<T.DietPlan>(`/doctor/bookings/${enc(id)}/diet-plan`, b),
  leave: (b: { from: string; to: string; reason: string }) => http.post<{ leave: T.Leave; cancelled: number }>('/doctor/leave', b),
  videoToken: (id: string) => http.get<{ roomId: string; token: string }>(`/bookings/${enc(id)}/video-token`),
};

export const lab = {
  bookings: (q: { date?: string; status?: string; q?: string }) => http.get<T.Booking[]>('/lab/bookings', q),
  collectors: () => http.get<T.Page<T.Staff>>('/hospital/staff', { role: 'collector', status: 'active' }),
  assign: (id: string, collectorUserId: string) => http.post<T.Booking>(`/lab/bookings/${enc(id)}/assign`, { collectorUserId }),
  status: (id: string, to: BookingStatus) => http.post<T.Booking>(`/lab/bookings/${enc(id)}/status`, { to }),
  uploadReport: (id: string, file: File, summary: T.LabReportSummary) => {
    const fd = new FormData();
    fd.set('file', file); fd.set('summary', JSON.stringify(summary));
    return http.post<T.LabReport>(`/lab/bookings/${enc(id)}/report`, fd);
  },
  collectorToday: () => http.get<T.Booking[]>('/lab/collector/today'),
};

