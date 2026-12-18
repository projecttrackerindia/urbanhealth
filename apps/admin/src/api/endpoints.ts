// Typed admin API for services/api (openapi.json, contract §7). Responses go through normalize.ts
// so pages work on one view shape, whether the backend is the real API or the in-memory mock.
import type { BookingStatus } from '@uh/shared';
import { ApiError, call, MOCK, refreshOnce } from './client';
import type {
  AuditEntry, AuditFilters, BookingDetail, BookingFilters, BookingRow, DietVideo, DietVideoInput, LiveSnapshot,
  OtpSendReq, OtpSendRes, OtpVerifyReq, OtpVerifyRes, Page, PartnerRow, PlatformSettings, Refund,
  Settlement, SettlementPeriod, SupportMessage, SupportThreadDetail, SupportThreadRow, ThreadStatus, UhRole, User,
  HospitalStatus, HospitalType,
} from './types';
import {
  PASCAL, SETTING_KEYS, nAudit, nBookingDetail, nBookingRow, nLive, nOtpSend, nPage, nPartnerDetail, nPartnerList, nRefund,
  nSettings, nSettlement, nSettlementPeriod, nThreadDetail, nThreadRow, nUser, nVideo,
} from './normalize';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Raw = any;
const UH: UhRole[] = ['uh_ops', 'uh_support', 'uh_finance', 'uh_super'];
export type PartnerAction = 'go_live' | 'pause' | 'resume' | 'reject' | 'clear_review_flag';
export type PartnerInvite = { name: string; contactName?: string; email: string; phone: string; city: string; area?: string; type: HospitalType };
/** Indian mobile numbers go to the API as +91XXXXXXXXXX. */
export const toE164 = (p: string) => { const d = p.replace(/\D/g, ''); return d.length === 10 ? `+91${d}` : d.length === 12 && d.startsWith('91') ? `+${d}` : p.trim(); };

async function bookingGet(id: string) { return nBookingDetail(await call<Raw>('GET', `/admin/bookings/${id}`)); }
async function threadGet(id: string): Promise<SupportThreadDetail> {
  const r = await call<Raw>('GET', `/admin/support/threads/${id}`);
  let refundable: number | null = null;
  // The API's thread payload has no refundable amount; read it from the booking.
  if (r.booking && r.booking.refundablePaise == null && !r.thread) refundable = (await bookingGet(r.booking.id).catch(() => null))?.refundablePaise ?? null;
  return nThreadDetail(r, refundable);
}
async function partnerGet(id: string) { return nPartnerDetail(await call<Raw>('GET', `/admin/partners/${id}`)); }
/** POST /admin/partners/:id/documents/:docId {status, note}; the answer is the document, so the partner is read again. */
async function reviewDoc(id: string, docId: string, status: 'verified' | 'rejected', note?: string) {
  await call<Raw>('POST', `/admin/partners/${id}/documents/${docId}`, { body: note ? { status, note } : { status } });
  return partnerGet(id);
}
/** PATCH /admin/partners/:id {action, reason} for go_live | pause | resume | reject | clear_review_flag. */
async function partnerAction(id: string, action: PartnerAction, reason: string) {
  return nPartnerDetail(await call<Raw>('PATCH', `/admin/partners/${id}`, { body: { action, reason } }));
}

export const api = {
  auth: {
    send: async (b: OtpSendReq): Promise<OtpSendRes> => nOtpSend(await call<Raw>('POST', '/auth/otp/send', { body: { ...b, target: b.target.includes('@') ? b.target.trim().toLowerCase() : toE164(b.target) } })),
    verify: async (b: OtpVerifyReq): Promise<OtpVerifyRes> => { const r = await call<Raw>('POST', '/auth/otp/verify', { body: b }); return { ...r, user: nUser(r.user) }; },
    refresh: async () => {
      const res = await refreshOnce();
      if (res.status !== 200) { const e = (res.body as Raw)?.error; throw new ApiError(res.status, e?.code ?? 'unauthorized', e?.message ?? 'Not signed in'); }
      const r = res.body as Raw;
      return { access: r.access as string, user: r.user ? nUser(r.user) : undefined };
    },
    logout: () => call<{ ok: true }>('POST', '/auth/logout', { body: {} }),
    me: async (): Promise<User> => nUser(await call<Raw>('GET', '/me')),
  },
  live: async (): Promise<LiveSnapshot> => nLive(await call<Raw>('GET', '/admin/live')),
  bookings: {
    list: async (f: BookingFilters): Promise<Page<BookingRow>> => nPage(await call<Raw>('GET', '/admin/bookings', { query: { ...f, limit: Math.min(100, f.limit ?? 25) } }), nBookingRow),
    exportCsv: (f: BookingFilters) => call<string>('GET', '/admin/bookings/export.csv', { query: { ...f, cursor: undefined, limit: undefined }, accept: 'text' }),
    get: (id: string): Promise<BookingDetail> => bookingGet(id),
    transition: async (id: string, to: BookingStatus, reason: string): Promise<BookingDetail> => nBookingDetail(await call<Raw>('POST', `/admin/bookings/${id}/transition`, { body: { to, reason } })),
  },
  refunds: {
    list: async (q: { status?: string; q?: string; cursor?: string; limit?: number }): Promise<Page<Refund>> => {
      const p = nPage(await call<Raw>('GET', '/admin/refunds', { query: { ...q, limit: Math.min(100, q.limit ?? 25) } }), (r) => nRefund(r));
      // The API has no ?q= on refunds; filter the page we have.
      if (q.q && !MOCK) { const s = q.q.toLowerCase(); p.items = p.items.filter((r) => r.bookingCode.toLowerCase().includes(s) || (r.utr ?? '').toLowerCase().includes(s) || r.patientName.toLowerCase().includes(s)); }
      return p;
    },
    create: async (b: { bookingId: string; amountPaise: number; reason: string; threadId?: string }): Promise<Pick<Refund, 'id' | 'amountPaise' | 'status' | 'utr'>> => call('POST', '/admin/refunds', { body: b }),
  },
  support: {
    list: async (q: { status?: ThreadStatus | 'mine' | ''; q?: string }): Promise<{ items: SupportThreadRow[]; counts: Record<ThreadStatus | 'mine', number> }> => {
      const r = await call<Raw>('GET', '/admin/support/threads', { query: { ...q, limit: 100 } });
      return { items: (r.items ?? []).map(nThreadRow), counts: r.counts };
    },
    get: threadGet,
    assign: async (id: string) => { await call('POST', `/admin/support/threads/${id}/assign`, { body: {} }); return threadGet(id); },
    reply: (id: string, body: string) => call<SupportMessage>('POST', `/admin/support/threads/${id}/reply`, { body: { body } }),
    resolve: async (id: string, note: string) => { await call('POST', `/admin/support/threads/${id}/resolve`, { body: note ? { note } : {} }); return threadGet(id); },
  },
  partners: {
    list: async (q: { status?: HospitalStatus | 'review' | ''; q?: string }): Promise<{ items: PartnerRow[]; counts: Record<string, number> }> =>
      nPartnerList(await call<Raw>('GET', '/admin/partners', { query: { ...q, limit: 100 } })),
    get: partnerGet,
    reviewDoc,
    verifyDoc: (id: string, docId: string) => reviewDoc(id, docId, 'verified'),
    rejectDoc: (id: string, docId: string, note: string) => reviewDoc(id, docId, 'rejected', note),
    action: partnerAction,
    goLive: (id: string, reason: string) => partnerAction(id, 'go_live', reason),
    resume: (id: string, reason: string) => partnerAction(id, 'resume', reason),
    reject: (id: string, reason: string) => partnerAction(id, 'reject', reason),
    pause: (id: string, reason: string) => partnerAction(id, 'pause', reason),
    invite: (b: PartnerInvite) => call<{ hospitalId: string; userId: string; status: string }>('POST', '/admin/partners/invite', { body: { ...b, phone: toE164(b.phone) } }),
    commission: async (id: string, commissionBps: number, reason: string) => nPartnerDetail(await call<Raw>('PATCH', `/admin/partners/${id}/commission`, { body: { commissionBps, reason } })),
    clearReview: (id: string, reason: string) => partnerAction(id, 'clear_review_flag', reason),
  },
  settlements: {
    list: async (period?: string): Promise<SettlementPeriod> => nSettlementPeriod(await call<Raw>('GET', '/admin/settlements', { query: { period, limit: 100 } })),
    /** The API takes the Monday and runs Monday 00:00 IST to the next Monday (exclusive). */
    run: async (periodFrom: string, periodTo: string): Promise<SettlementPeriod> =>
      nSettlementPeriod(await call<Raw>('POST', '/admin/settlements/run', { body: MOCK ? { periodFrom, periodTo } : { periodFrom } })),
    approve: async (id: string): Promise<Settlement> => nSettlement(await call<Raw>('POST', `/admin/settlements/${id}/approve`, { body: {} })),
    hold: async (id: string, reason: string): Promise<Settlement> => nSettlement(await call<Raw>('POST', `/admin/settlements/${id}/hold`, { body: { reason } })),
    pay: async (id: string, utr: string): Promise<Settlement> => nSettlement(await call<Raw>('POST', `/admin/settlements/${id}/pay`, { body: { utr } })),
    /** Server-side exports (real API only; the mock builds the same files in src/lib/tax.ts). */
    gstr8Csv: (period: string) => call<string>('GET', '/admin/settlements/gstr8.csv', { query: { period }, accept: 'text' }),
    tdsCsv: (period: string) => call<string>('GET', '/admin/settlements/tds.csv', { query: { period }, accept: 'text' }),
    invoiceHtml: (id: string) => call<string>('GET', `/admin/settlements/${id}/invoice.html`, { accept: 'text' }),
  },
  diet: {
    list: async (q: { q?: string; published?: string }): Promise<{ items: DietVideo[] }> => {
      const published = MOCK ? q.published : q.published === 'yes' ? 'true' : q.published === 'no' ? 'false' : undefined;
      const r = await call<Raw>('GET', '/admin/diet/videos', { query: { q: q.q, published, limit: 100 } });
      return { items: (r.items ?? []).map(nVideo) };
    },
    create: async (b: DietVideoInput) => nVideo(await call<Raw>('POST', '/admin/diet/videos', { body: b })),
    update: async (id: string, b: Partial<DietVideoInput>) => nVideo(await call<Raw>('PATCH', `/admin/diet/videos/${id}`, { body: b })),
    remove: (id: string) => call<{ ok: true }>('DELETE', `/admin/diet/videos/${id}`),
  },
  users: {
    /** Only Urban Health staff: the API lists every user, so ask per uh_* role. */
    list: async (): Promise<{ items: User[] }> => {
      if (MOCK) return { items: ((await call<Raw>('GET', '/admin/users')).items ?? []).map(nUser) };
      const pages = await Promise.all(UH.map((role) => call<Raw>('GET', '/admin/users', { query: { role, limit: 100 } })));
      return { items: pages.flatMap((p) => p.items ?? []).map(nUser).sort((a, b) => a.name.localeCompare(b.name)) };
    },
    invite: async (b: { name: string; email: string; phone?: string; role: UhRole }) => nUser(await call<Raw>('POST', '/admin/users', { body: { ...b, phone: b.phone ? toE164(b.phone) : undefined } })),
    update: async (id: string, b: { role?: UhRole; status?: 'active' | 'disabled'; reason: string }) => nUser(await call<Raw>('PATCH', `/admin/users/${id}`, { body: b })),
  },
  settings: {
    get: async (): Promise<PlatformSettings> => nSettings(await call<Raw>('GET', '/admin/settings')),
    put: async (values: PlatformSettings, reason: string): Promise<PlatformSettings> =>
      nSettings(await call<Raw>('PUT', '/admin/settings', { body: { values: Object.fromEntries(SETTING_KEYS.map((k) => [k, values[k]])), reason } })),
  },
  audit: async (f: AuditFilters): Promise<Page<AuditEntry>> => {
    const query = { entity: f.entity ? (MOCK ? f.entity : PASCAL(f.entity)) : undefined, actor: f.actor || undefined, cursor: f.cursor, limit: Math.min(100, f.limit ?? 30), ...(MOCK ? { action: f.action } : {}) };
    const p = nPage(await call<Raw>('GET', '/admin/audit', { query }), nAudit);
    // The API has no action filter; narrow the page by action prefix.
    if (f.action && !MOCK) p.items = p.items.filter((a) => a.action.startsWith(f.action!));
    return p;
  },
};
