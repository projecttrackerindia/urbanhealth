// Maps services/api responses (openapi.json) onto the console's view types.
// Every normaliser is idempotent: the in-memory mock already speaks the view shape and passes through.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { DEFAULTS, type BookingStatus, type Role } from '@uh/shared';
import type {
  AuditEntry, BookingDetail, BookingRow, DietVideo, LiveAlert, LiveSnapshot, OtpSendRes, PartnerDetail, PartnerRow, PlatformSettings,
  Refund, Settlement, SettlementPeriod, SettlementTotals, SupportThreadDetail, SupportThreadRow, User, Page,
} from './types';
import { addDaysYmd, istDate, mondayOf } from '@/lib/time';
import { isInProgress } from '@/lib/booking';
import { isUhRole, ROLE_LABEL } from '@/lib/perm';

type Raw = Record<string, any>;
const ROLE_NAME: Record<string, string> = { customer: 'Customer', system: 'Automatic', front_desk: 'Front desk', hospital_admin: 'Hospital admin', doctor: 'Doctor', dietitian: 'Dietitian', lab_staff: 'Lab staff', collector: 'Collector' };
export const roleName = (r: string) => (isUhRole(r) ? ROLE_LABEL[r] : ROLE_NAME[r] ?? r);

export const nOtpSend = (r: Raw): OtpSendRes => ({
  challengeId: r.challengeId, channel: r.channel,
  resendInSec: r.resendInSec ?? r.resendAfterSec ?? 30,
  expiresInSec: r.expiresInSec ?? (r.expiresAt ? Math.max(0, Math.round((Date.parse(r.expiresAt) - Date.now()) / 1000)) : 300),
  maskedTarget: r.maskedTarget ?? r.deliveredTo ?? '',
});

export const nUser = (u: Raw): User => ({
  id: u.id, name: u.name ?? '', email: u.email ?? null, phone: u.phone ?? null, role: u.role, hospitalId: u.hospitalId ?? null,
  status: u.status ?? 'active', createdAt: u.createdAt ?? '', lastActiveAt: u.lastActiveAt ?? null,
});

const paymentsOf = (b: Raw) => (Array.isArray(b.payments) ? b.payments : []);
export function nBookingRow(b: Raw): BookingRow {
  if ('patientName' in b) return b as BookingRow;
  const p = paymentsOf(b)[0];
  return {
    id: b.id, code: b.code, type: b.type, mode: b.mode, status: b.status,
    patientName: b.patient?.name ?? '', customerPhone: b.customerPhone ?? b.customer?.phone ?? '',
    hospitalId: b.hospitalId, hospitalName: b.hospital?.name ?? '', providerName: b.provider?.name ?? null,
    labTestNames: b.labTestNames ?? (b.labTests ?? []).map((t: Raw) => t.name), startsAt: b.startsAt, endsAt: b.endsAt, payMode: b.payMode,
    paymentStatus: b.paymentStatus ?? p?.status ?? null, paymentMethod: b.paymentMethod ?? p?.method ?? null, totalPaise: b.totalPaise, createdAt: b.createdAt,
  };
}

export function nRefund(r: Raw, ctx: { bookingId?: string; bookingCode?: string; hospitalName?: string; patientName?: string } = {}): Refund {
  if (r.initiatedBy) return r as Refund;
  const role = (r.initiatedRole ?? (r.rule === 'manual' ? 'uh_support' : 'system')) as Role;
  return {
    id: r.id, paymentId: r.paymentId ?? '', bookingId: r.bookingId ?? ctx.bookingId ?? '', bookingCode: r.bookingCode ?? ctx.bookingCode ?? '',
    hospitalName: r.hospitalName ?? ctx.hospitalName ?? '', patientName: r.patientName ?? ctx.patientName ?? '', amountPaise: r.amountPaise,
    reason: r.reason ?? '', initiatedBy: { id: '', name: roleName(role), role }, status: r.status, gatewayRefundId: r.gatewayRefundId ?? null,
    utr: r.utr ?? null, createdAt: r.createdAt,
  };
}

export function nBookingDetail(d: Raw): BookingDetail {
  if (d.booking && d.events) return d as BookingDetail;
  const row = nBookingRow(d);
  const ledger: Raw[] = Array.isArray(d.ledger) ? d.ledger : [];
  // The original commission charge (later reversals on cancellation don't change the rate).
  const comm = Math.abs(ledger.find((l) => l.account === 'partner' && l.kind === 'commission' && l.amountPaise < 0)?.amountPaise ?? 0);
  const base = d.feePaise - (d.discountPaise ?? 0);
  const commissionBps = d.commissionBps ?? (comm && base ? Math.round((comm * 10000) / base) : DEFAULTS.commissionBps);
  const payments = paymentsOf(d).map((p: Raw) => ({
    id: p.id, bookingId: d.id, gateway: 'razorpay' as const, orderId: p.orderId ?? '', paymentId: p.paymentId ?? null, status: p.status,
    amountPaise: p.amountPaise, method: p.method ?? null, capturedAt: p.capturedAt ?? null, createdAt: p.createdAt ?? p.capturedAt ?? d.createdAt,
  }));
  const refundable = d.refundablePaise ?? paymentsOf(d)
    .filter((p: Raw) => ['captured', 'partially_refunded', 'refunded'].includes(p.status))
    .reduce((a: number, p: Raw) => a + p.amountPaise - (p.refundedPaise ?? 0), 0);
  const events = (d.timeline ?? []).map((e: Raw, i: number) => ({
    id: e.id ?? `ev${i}`, bookingId: d.id, from: e.from ?? null, to: e.to, actorUserId: e.actorUserId ?? null,
    actorName: e.actorName ?? '', actorRole: e.actorRole, reason: e.reason && e.reason !== 'created' ? e.reason : null, at: e.at,
  }));
  // The creation event always comes first, whatever its timestamp.
  events.sort((a: Raw, b: Raw) => (a.from === null ? -1 : b.from === null ? 1 : a.at.localeCompare(b.at)));
  return {
    booking: {
      ...row, patientId: d.patientId, customerId: d.customerId, providerId: d.providerId ?? null, branchName: d.branch?.name ?? null,
      feePaise: d.feePaise, platformFeePaise: d.platformFeePaise, discountPaise: d.discountPaise ?? 0, notes: d.notes ?? null,
      cancelReason: d.cancelReason ?? null, cancelledBy: d.cancelledBy ?? null, tokenNo: d.tokenNo ?? null, followUpOfId: d.followUpOfId ?? null,
      rescheduledFromId: d.rescheduledFromId ?? null, commissionBps,
      labTestNames: row.labTestNames.length ? row.labTestNames : (d.labTests ?? []).map((t: Raw) => t.name),
      paymentStatus: row.paymentStatus, paymentMethod: row.paymentMethod,
    },
    patient: { id: d.patient?.id ?? d.patientId, name: d.patient?.name ?? '', relation: d.patient?.relation ?? '', gender: d.patient?.gender ?? '', dob: d.patient?.dob ?? null },
    customer: { id: d.customerId, name: d.customer?.name ?? '', phone: d.customer?.phone ?? null, email: d.customer?.email ?? null },
    events,
    payments,
    refunds: (d.refunds ?? []).map((r: Raw) => nRefund(r, { bookingId: d.id, bookingCode: d.code, hospitalName: row.hospitalName, patientName: row.patientName })),
    notifications: (d.notifications ?? []).map((n: Raw) => {
      const del: Raw[] = n.deliveries ?? [];
      return {
        id: n.id, userId: n.userId ?? d.customerId, kind: n.kind, title: n.title, body: n.body, readAt: n.readAt ?? null,
        channel: n.channel ?? del[0]?.channel ?? 'inapp', sentAt: n.sentAt ?? del.find((x) => x.sentAt)?.sentAt ?? n.createdAt ?? null,
        deliveries: n.deliveries ? del.map((x) => ({ channel: x.channel, status: x.status, sentAt: x.sentAt ?? null, lastError: x.lastError ?? null })) : undefined,
      };
    }),
    refundablePaise: Math.max(0, refundable),
  };
}

const STAGES: [string, BookingStatus[]][] = [
  ['Unpaid', ['pending_payment']], ['Confirmed', ['confirmed']], ['Arrived', ['checked_in', 'waiting_room']],
  ['In consult', ['with_doctor', 'in_call']], ['Lab running', ['collector_assigned', 'collector_on_way', 'collector_arrived', 'sample_collected', 'processing']],
  ['Done', ['completed', 'report_ready']],
];
const ALERT_KIND: Record<string, LiveAlert['kind']> = {
  doctor_late: 'doctor_late', payment_failed: 'payment_failed', payment_failures: 'payment_failed', clinic_cancellation: 'clinic_cancellation', partner_review: 'review_flag',
  review_flag: 'review_flag', support_waiting: 'support_sla', support_sla: 'support_sla', refund_failed: 'refund_failed', messages_failed: 'messages_failed',
};
export function nLive(r: Raw): LiveSnapshot {
  if (r.byStage) return r as LiveSnapshot;
  // (mock returns the view shape directly)
  const c: Record<string, number> = r.counts ?? {};
  const n = (ss: string[]) => ss.reduce((a, s) => a + (c[s] ?? 0), 0);
  const alerts: LiveAlert[] = (r.alerts ?? []).map((a: Raw, i: number) => ({
    id: `${a.kind}_${a.bookingId ?? a.hospitalId ?? i}`, kind: ALERT_KIND[a.kind] ?? 'messages_failed', severity: a.severity === 'high' ? 'high' : 'medium',
    title: a.title ?? a.message ?? a.kind, detail: a.detail ?? '', at: a.at ?? '', bookingId: a.bookingId ?? (a.bookingIds?.length === 1 ? a.bookingIds[0] : undefined), hospitalId: a.hospitalId, threadId: a.threadId, minutes: a.minutes,
  }));
  return {
    at: new Date().toISOString(),
    counts: {
      today: r.total ?? 0, inProgress: Object.entries(c).filter(([s]) => isInProgress(s as BookingStatus)).reduce((a, [, v]) => a + v, 0), needAttention: alerts.length,
      completedToday: n(['completed', 'report_ready']), cancelledToday: n(['cancelled_by_clinic', 'cancelled_by_patient']), noShowToday: n(['no_show']), grossTodayPaise: null,
      pendingPaymentAll: r.pendingPayment,
      cancelledByPatientToday: n(['cancelled_by_patient']), cancelledByClinicToday: n(['cancelled_by_clinic']),
      lateDoctors: r.lateDoctors, paymentFailures24h: r.paymentFailures24h, clinicCancellations24h: r.clinicCancellations24h,
    },
    byStage: STAGES.map(([stage, ss]) => ({ stage, count: n(ss) })),
    alerts,
    support: { waitingHuman: r.supportWaiting ?? 0, withHuman: null, botResolvedToday: null, handedOffToday: null },
    partners: { live: null, inReview: r.partnersInReview ?? 0, paused: null, reviewFlags: r.reviewFlags ?? alerts.filter((a) => a.kind === 'review_flag').length, providersOnShift: null },
  };
}

export function nPartnerRow(h: Raw): PartnerRow {
  return {
    id: h.id, name: h.name, type: h.type, status: h.status, city: h.city, area: h.area, commissionBps: h.commissionBps, reviewFlag: !!h.reviewFlag,
    clinicCancellations7d: h.clinicCancellations7d ?? h.clinicCancels7d ?? null, docsVerified: h.docsVerified ?? null, docsTotal: h.docsTotal ?? h.documents ?? null,
    providers: h.providers ?? 0, bookings30d: h.bookings30d ?? null,
    bankLinked: h.bankLinked ?? (h.bankAccountRef !== undefined ? !!h.bankAccountRef : null), bankLast4: h.bankLast4 ?? null,
  };
}
export function nPartnerList(r: Raw): { items: PartnerRow[]; counts: Record<string, number> } {
  const counts: Record<string, number> = { ...(r.counts ?? {}) };
  if (counts.all == null) counts.all = Object.entries(counts).filter(([k]) => k !== 'review').reduce((a, [, v]) => a + v, 0);
  return { items: (r.items ?? []).map(nPartnerRow), counts };
}

export function nPartnerDetail(r: Raw): PartnerDetail {
  if (r.hospital && r.documents) return r as PartnerDetail;
  const docs = (r.documents ?? []).map((d: Raw) => ({
    id: d.id, hospitalId: r.id, kind: d.kind, fileKey: d.fileKey ?? d.fileName ?? '', fileUrl: d.url ?? d.fileUrl, status: d.status,
    expiresAt: d.expiresAt ?? null, note: d.note ?? null, uploadedAt: d.uploadedAt ?? null,
  }));
  // Mirrors the API's go-live gate (licence verified + agreement accepted).
  const blockers: string[] = [];
  if (r.status !== 'live') {
    if (!docs.some((d: Raw) => (d.kind === 'clinical_establishment' || d.kind === 'lab_accreditation') && d.status === 'verified')) blockers.push('verify the clinical establishment or lab accreditation');
    if (!r.agreementAcceptedAt) blockers.push('partner has not accepted the agreement');
    if (r.status === 'draft') blockers.push('partner has not submitted the application');
  }
  return {
    hospital: {
      id: r.id, name: r.name, slug: r.slug ?? '', type: r.type, status: r.status, gstin: r.gstin ?? '', pan: r.pan ?? '',
      bankAccountRef: r.bankAccountRef ?? (r.bankLinked ? 'linked' : null), commissionBps: r.commissionBps, city: r.city, area: r.area, about: r.about ?? '', createdAt: r.createdAt ?? '',
    },
    documents: docs,
    branches: (r.branches ?? []).map((b: Raw) => ({ id: b.id, hospitalId: r.id, name: b.name, area: b.area ?? '', city: b.city ?? '', phone: b.phone ?? '' })),
    reviewFlag: !!r.reviewFlag, clinicCancellations7d: r.clinicCancellations7d ?? r.clinicCancels7d ?? 0, recentClinicCancellations: r.recentClinicCancellations ?? [],
    providers: (r.providers ?? []).map((p: Raw) => ({ id: p.id, name: p.name, kind: p.kind, status: p.status })),
    stats: r.stats ?? null, goLiveBlockers: r.goLiveBlockers ?? blockers, rejectReason: r.rejectReason ?? null,
  };
}

/** thread.summary from the API: a string, or {summary|text, handoffReason|reason, confidence}. Empty → no panel. */
export function nSummary(s: unknown): SupportThreadDetail['botSummary'] {
  if (!s) return null;
  if (typeof s === 'string') return s.trim() ? { summary: s, handoffReason: null, confidence: null } : null;
  const o = s as Raw;
  const text = o.summary ?? o.text ?? o.issue ?? '';
  if (!String(text).trim()) return null;
  return { summary: String(text), handoffReason: o.handoffReason ?? o.reason ?? null, confidence: typeof o.confidence === 'number' ? o.confidence : null };
}

const PRIORITY: SupportThreadRow['priority'][] = ['urgent', 'high', 'normal', 'low'];
const SLA_FIRST_MIN = 15;
export function nThreadRow(t: Raw): SupportThreadRow {
  if ('userName' in t) return t as SupportThreadRow;
  const prio = typeof t.priority === 'number' ? PRIORITY[Math.min(3, Math.max(0, t.priority))] : t.priority ?? 'normal';
  const waitingSince = t.waitingSince ?? (t.status === 'waiting_human' ? t.updatedAt : null);
  return {
    id: t.id, userId: t.userId ?? t.user?.id ?? '', userName: t.user?.name ?? '', userPhone: t.user?.phone ?? null, bookingId: t.bookingId ?? null,
    bookingCode: t.bookingCode ?? t.booking?.code ?? null, status: t.status, assignedTo: t.assignedTo ?? null, assignedToName: t.assignedToName ?? null,
    priority: prio, subject: t.subject ?? '', lastMessage: t.lastMessage ?? '', lastMessageAt: t.lastMessageAt ?? t.updatedAt ?? t.createdAt,
    waitingSince, firstResponseAt: t.firstResponseAt ?? null, createdAt: t.createdAt,
    // The API has no SLA field yet: first-reply SLA counts from when the thread last changed.
    slaDueAt: t.slaDueAt ?? (waitingSince && !Number.isNaN(Date.parse(waitingSince)) ? new Date(Date.parse(waitingSince) + SLA_FIRST_MIN * 60_000).toISOString() : null),
  };
}
export function nThreadDetail(r: Raw, refundablePaise: number | null): SupportThreadDetail {
  if (r.thread) return r as SupportThreadDetail;
  const row = nThreadRow(r);
  const msgs: Raw[] = r.messages ?? [];
  const last = [...msgs].reverse().find((m) => m.from !== 'system');
  const b = r.booking;
  return {
    thread: { ...row, lastMessage: row.lastMessage || last?.body || '', lastMessageAt: last?.at ?? row.lastMessageAt, bookingCode: row.bookingCode ?? b?.code ?? null },
    messages: msgs.map((m) => ({
      id: m.id, threadId: r.id, from: m.from, body: m.body, meta: m.meta ?? null, at: m.at,
      authorName: m.authorName ?? (m.from === 'bot' ? 'Claude support agent' : m.from === 'user' ? row.userName : m.from === 'agent' ? 'Support agent' : 'System'),
    })),
    botSummary: r.botSummary ?? nSummary(r.summary),
    booking: b ? {
      id: b.id, code: b.code, status: b.status, type: b.type, mode: b.mode, startsAt: b.startsAt, hospitalName: b.hospital?.name ?? b.hospitalName ?? '',
      providerName: b.provider?.name ?? b.providerName ?? null, totalPaise: b.totalPaise, refundablePaise: b.refundablePaise ?? refundablePaise ?? 0,
    } : null,
  };
}

/** API periods are UTC instants of IST midnights with an exclusive end; the console uses inclusive IST dates. */
const ymd = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : istDate(v));
const ymdEnd = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : istDate(new Date(Date.parse(v) - 1)));
export function nSettlement(s: Raw): Settlement {
  return {
    ...(s as Settlement), periodFrom: ymd(s.periodFrom), periodTo: ymdEnd(s.periodTo), hospitalName: s.hospitalName ?? s.hospital?.name ?? '',
    bookings: s.bookings ?? s.bookingCount ?? 0, adjustmentsPaise: s.adjustmentsPaise ?? 0, transferId: s.transferId ?? null, approvedBy: s.approvedBy ?? null,
    gstin: s.gstin ?? '', pan: s.pan ?? '', taxablePaise: s.taxablePaise ?? 0, taxableRefundsPaise: s.taxableRefundsPaise ?? 0, invoiceNo: s.invoiceNo ?? '',
  };
}
const EMPTY: SettlementTotals = { bookings: 0, grossPaise: 0, commissionPaise: 0, gstPaise: 0, tcsPaise: 0, tdsPaise: 0, refundsPaise: 0, netPaise: 0 };
export function nSettlementPeriod(r: Raw): SettlementPeriod {
  const lastMon = addDaysYmd(mondayOf(istDate()), -7);
  const from = r.periodFrom ? ymd(r.periodFrom) : lastMon;
  const periods = (r.periods ?? []).map((p: Raw) => ({ periodFrom: ymd(p.periodFrom), periodTo: ymdEnd(p.periodTo) }));
  return {
    periodFrom: from, periodTo: r.periodTo ? ymdEnd(r.periodTo) : addDaysYmd(from, 6), items: (r.items ?? []).map(nSettlement), totals: { ...EMPTY, ...(r.totals ?? {}) },
    periods: periods.length ? periods : [{ periodFrom: from, periodTo: addDaysYmd(from, 6) }],
  };
}

export const nVideo = (v: Raw): DietVideo => ({ ...(v as DietVideo), dietTags: v.dietTags ?? [], steps: v.steps ?? [], updatedAt: v.updatedAt ?? v.createdAt ?? null });

const SNAKE = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
export const PASCAL = (s: string) => s.split('_').map((w) => w[0].toUpperCase() + w.slice(1)).join('');
export const nAudit = (a: Raw): AuditEntry => ({
  id: a.id, actorUserId: a.actorUserId ?? '', actorName: a.actorName ?? a.actorRole, actorRole: a.actorRole, action: a.action,
  entity: SNAKE(a.entity ?? ''), entityId: a.entityId ?? '', before: a.before ?? null, after: a.after ?? null,
  reason: a.reason ?? (a.after as Raw | null)?.reason ?? null, ip: a.ip ?? '', at: a.at,
});

export const SETTING_KEYS: (keyof PlatformSettings)[] = ['platform_fee_paise', 'commission_default_bps', 'tds_bps', 'full_refund_hours', 'half_refund_hours', 'free_reschedule_hours', 'support_refund_cap_paise', 'bot_refund_cap_paise'];
export const nSettings = (r: Raw): PlatformSettings => Object.fromEntries(SETTING_KEYS.map((k) => [k, Number(r[k])])) as PlatformSettings;

export const nPage = <T,>(r: Raw, f: (x: Raw) => T): Page<T> => ({ items: (r.items ?? []).map(f), nextCursor: r.nextCursor ?? null, total: r.total });
