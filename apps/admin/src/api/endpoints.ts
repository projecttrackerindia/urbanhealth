// Typed admin API, one function per route in contract §7.
import type { BookingStatus } from '@uh/shared';
import { call } from './client';
import type {
  AuditEntry, AuditFilters, BookingDetail, BookingFilters, BookingRow, DietVideo, DietVideoInput, LiveSnapshot,
  OtpSendReq, OtpSendRes, OtpVerifyReq, OtpVerifyRes, Page, PartnerDetail, PartnerRow, PlatformSettings, Refund,
  Settlement, SettlementPeriod, SupportMessage, SupportThreadDetail, SupportThreadRow, ThreadStatus, UhRole, User,
  HospitalStatus,
} from './types';

export const api = {
  auth: {
    send: (b: OtpSendReq) => call<OtpSendRes>('POST', '/auth/otp/send', { body: b }),
    verify: (b: OtpVerifyReq) => call<OtpVerifyRes>('POST', '/auth/otp/verify', { body: b }),
    refresh: () => call<{ access: string; refresh?: string; user?: User }>('POST', '/auth/refresh', { body: {}, noRetry: true }),
    logout: () => call<{ ok: true }>('POST', '/auth/logout', { body: {} }),
    me: () => call<User>('GET', '/me'),
  },
  live: () => call<LiveSnapshot>('GET', '/admin/live'),
  bookings: {
    list: (f: BookingFilters) => call<Page<BookingRow>>('GET', '/admin/bookings', { query: { ...f } }),
    exportCsv: (f: BookingFilters) => call<string>('GET', '/admin/bookings/export.csv', { query: { ...f, cursor: undefined, limit: undefined }, accept: 'text' }),
    get: (id: string) => call<BookingDetail>('GET', `/admin/bookings/${id}`),
    transition: (id: string, to: BookingStatus, reason: string) => call<BookingDetail>('POST', `/admin/bookings/${id}/transition`, { body: { to, reason } }),
  },
  refunds: {
    list: (q: { status?: string; q?: string; cursor?: string; limit?: number }) => call<Page<Refund>>('GET', '/admin/refunds', { query: q }),
    create: (b: { bookingId: string; amountPaise: number; reason: string; threadId?: string }) => call<Refund>('POST', '/admin/refunds', { body: b }),
  },
  support: {
    list: (q: { status?: ThreadStatus | 'mine' | ''; q?: string }) => call<{ items: SupportThreadRow[]; counts: Record<ThreadStatus | 'mine', number> }>('GET', '/admin/support/threads', { query: q }),
    get: (id: string) => call<SupportThreadDetail>('GET', `/admin/support/threads/${id}`),
    assign: (id: string) => call<SupportThreadDetail>('POST', `/admin/support/threads/${id}/assign`, { body: {} }),
    reply: (id: string, body: string) => call<SupportMessage>('POST', `/admin/support/threads/${id}/messages`, { body: { body } }),
    resolve: (id: string, note: string) => call<SupportThreadDetail>('POST', `/admin/support/threads/${id}/resolve`, { body: { note } }),
  },
  partners: {
    list: (q: { status?: HospitalStatus | 'review' | ''; q?: string }) => call<{ items: PartnerRow[]; counts: Record<string, number> }>('GET', '/admin/partners', { query: q }),
    get: (id: string) => call<PartnerDetail>('GET', `/admin/partners/${id}`),
    verifyDoc: (id: string, docId: string) => call<PartnerDetail>('POST', `/admin/partners/${id}/documents/${docId}/verify`, { body: {} }),
    rejectDoc: (id: string, docId: string, note: string) => call<PartnerDetail>('POST', `/admin/partners/${id}/documents/${docId}/reject`, { body: { note } }),
    goLive: (id: string, reason: string) => call<PartnerDetail>('POST', `/admin/partners/${id}/go-live`, { body: { reason } }),
    pause: (id: string, reason: string) => call<PartnerDetail>('POST', `/admin/partners/${id}/pause`, { body: { reason } }),
    commission: (id: string, commissionBps: number, reason: string) => call<PartnerDetail>('PATCH', `/admin/partners/${id}/commission`, { body: { commissionBps, reason } }),
    clearReview: (id: string, reason: string) => call<PartnerDetail>('POST', `/admin/partners/${id}/clear-review`, { body: { reason } }),
  },
  settlements: {
    list: (period?: string) => call<SettlementPeriod>('GET', '/admin/settlements', { query: { period } }),
    run: (periodFrom: string, periodTo: string) => call<SettlementPeriod>('POST', '/admin/settlements/run', { body: { periodFrom, periodTo } }),
    approve: (id: string) => call<Settlement>('POST', `/admin/settlements/${id}/approve`, { body: {} }),
    hold: (id: string, reason: string) => call<Settlement>('POST', `/admin/settlements/${id}/hold`, { body: { reason } }),
    pay: (id: string, utr: string) => call<Settlement>('POST', `/admin/settlements/${id}/pay`, { body: { utr } }),
  },
  diet: {
    list: (q: { q?: string; published?: string }) => call<{ items: DietVideo[] }>('GET', '/admin/diet/videos', { query: q }),
    create: (b: DietVideoInput) => call<DietVideo>('POST', '/admin/diet/videos', { body: b }),
    update: (id: string, b: Partial<DietVideoInput>) => call<DietVideo>('PATCH', `/admin/diet/videos/${id}`, { body: b }),
    remove: (id: string) => call<{ ok: true }>('DELETE', `/admin/diet/videos/${id}`),
  },
  users: {
    list: () => call<{ items: User[] }>('GET', '/admin/users'),
    invite: (b: { name: string; email: string; phone?: string; role: UhRole }) => call<User>('POST', '/admin/users', { body: b }),
    update: (id: string, b: { role?: UhRole; status?: 'active' | 'disabled'; reason: string }) => call<User>('PATCH', `/admin/users/${id}`, { body: b }),
  },
  settings: {
    get: () => call<PlatformSettings>('GET', '/admin/settings'),
    put: (values: PlatformSettings, reason: string) => call<PlatformSettings>('PUT', '/admin/settings', { body: { values, reason } }),
  },
  audit: (f: AuditFilters) => call<Page<AuditEntry>>('GET', '/admin/audit', { query: { ...f } }),
};
