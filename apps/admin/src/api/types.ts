// Types for the admin API, contract §4 (data model) and §7 (admin routes).
// Money is integer paise; times are ISO strings in UTC.
import type { BookingMode, BookingStatus, BookingType, Role } from '@uh/shared';

export type ID = string;
export type ISO = string;

export type ApiErrorBody = { error: { code: string; message: string; field?: string } };
export type Page<T> = { items: T[]; nextCursor: string | null; total?: number };

export type UhRole = 'uh_ops' | 'uh_support' | 'uh_finance' | 'uh_super';

export type User = {
  id: ID;
  name: string;
  email: string | null;
  phone: string | null;
  role: Role;
  hospitalId: ID | null;
  status: 'active' | 'disabled';
  createdAt: ISO;
  lastActiveAt?: ISO | null;
};

// ---- auth
export type OtpChannel = 'whatsapp' | 'email';
export type OtpSendReq = { target: string; channel: OtpChannel };
export type OtpSendRes = { challengeId: ID; channel: OtpChannel; resendInSec: number; expiresInSec: number; maskedTarget: string };
export type OtpVerifyReq = { challengeId: ID; code: string };
export type OtpVerifyRes = { access: string; refresh: string; user: User; isNew: boolean };

// ---- hospitals / partners
export type HospitalType = 'hospital' | 'clinic' | 'lab' | 'diet_center';
export type HospitalStatus = 'draft' | 'in_review' | 'live' | 'paused' | 'rejected';
export type DocKind = 'clinical_establishment' | 'lab_accreditation' | 'gst' | 'pan' | 'cancelled_cheque' | 'agreement';
export type PartnerDocument = {
  id: ID; hospitalId: ID; kind: DocKind; fileKey: string; fileUrl?: string;
  status: 'uploaded' | 'verified' | 'rejected'; expiresAt: ISO | null; note: string | null; uploadedAt: ISO | null;
};
export type Branch = { id: ID; hospitalId: ID; name: string; area: string; city: string; phone: string };
export type Hospital = {
  id: ID; name: string; slug: string; type: HospitalType; status: HospitalStatus;
  gstin: string; pan: string; bankAccountRef: string | null; commissionBps: number;
  city: string; area: string; about: string; createdAt: ISO;
};
export type PartnerRow = Pick<Hospital, 'id' | 'name' | 'type' | 'status' | 'city' | 'area' | 'commissionBps'> & {
  reviewFlag: boolean; clinicCancellations7d: number | null; docsVerified: number | null; docsTotal: number | null;
  providers: number; bookings30d: number | null;
  bankLinked?: boolean | null;
  bankLast4?: string | null;
};
export type PartnerDetail = {
  hospital: Hospital; documents: PartnerDocument[]; branches: Branch[];
  reviewFlag: boolean; clinicCancellations7d: number; recentClinicCancellations: { bookingId: ID; code: string; at: ISO; reason: string | null }[];
  providers: { id: ID; name: string; kind: 'doctor' | 'dietitian'; status: string }[];
  stats: { bookings30d: number; completed30d: number; gross30dPaise: number } | null;
  goLiveBlockers: string[];
  rejectReason?: string | null;
};

// ---- bookings
export type PaymentStatus = 'created' | 'authorized' | 'captured' | 'failed' | 'refunded' | 'partially_refunded';
export type Payment = {
  id: ID; bookingId: ID; gateway: 'razorpay'; orderId: string; paymentId: string | null;
  status: PaymentStatus; amountPaise: number; method: string | null; capturedAt: ISO | null; createdAt: ISO;
};
export type RefundStatus = 'pending' | 'processed' | 'failed';
export type Refund = {
  id: ID; paymentId: ID; bookingId: ID; bookingCode: string; hospitalName: string; patientName: string;
  amountPaise: number; reason: string; initiatedBy: { id: ID; name: string; role: Role };
  status: RefundStatus; gatewayRefundId: string | null; utr: string | null; createdAt: ISO;
};
export type BookingEvent = {
  id: ID; bookingId: ID; from: BookingStatus | null; to: BookingStatus;
  actorUserId: ID | null; actorName: string; actorRole: Role; reason: string | null; at: ISO;
};
export type NotificationDelivery = { channel: 'push' | 'whatsapp' | 'email' | 'inapp'; status: string; sentAt: ISO | null; lastError?: string | null };
export type NotificationSent = {
  id: ID; userId: ID; kind: string; title: string; body: string;
  channel: 'push' | 'whatsapp' | 'email' | 'inapp'; sentAt: ISO | null; readAt: ISO | null;
  /** One entry per channel the message went out on (real API). */
  deliveries?: NotificationDelivery[];
};
export type BookingRow = {
  id: ID; code: string; type: BookingType; mode: BookingMode; status: BookingStatus;
  patientName: string; customerPhone: string; hospitalId: ID; hospitalName: string;
  providerName: string | null; labTestNames: string[]; startsAt: ISO; endsAt: ISO;
  payMode: 'online' | 'at_clinic'; paymentStatus: PaymentStatus | null; paymentMethod: string | null;
  totalPaise: number; createdAt: ISO;
};
export type Booking = BookingRow & {
  patientId: ID; customerId: ID; providerId: ID | null; branchName: string | null;
  feePaise: number; platformFeePaise: number; discountPaise: number;
  notes: string | null; cancelReason: string | null; cancelledBy: Role | null;
  tokenNo: number | null; followUpOfId: ID | null; rescheduledFromId: ID | null;
  commissionBps: number;
};
export type BookingDetail = {
  booking: Booking;
  patient: { id: ID; name: string; relation: string; gender: string; dob: string | null };
  customer: { id: ID; name: string; phone: string | null; email: string | null };
  events: BookingEvent[]; payments: Payment[]; refunds: Refund[]; notifications: NotificationSent[];
  refundablePaise: number;
};
export type BookingFilters = {
  q?: string; hospital?: string; type?: BookingType | ''; status?: BookingStatus | ''; date?: string; cursor?: string; limit?: number;
};

// ---- live ops
export type AlertKind = 'doctor_late' | 'payment_failed' | 'clinic_cancellation' | 'review_flag' | 'support_sla' | 'refund_failed' | 'messages_failed';
export type LiveAlert = {
  id: string; kind: AlertKind; severity: 'high' | 'medium'; title: string; detail: string; at: ISO;
  bookingId?: ID; hospitalId?: ID; threadId?: ID; minutes?: number;
};
export type LiveSnapshot = {
  at: ISO;
  counts: { today: number; inProgress: number; needAttention: number; completedToday: number; cancelledToday: number; noShowToday: number; grossTodayPaise: number | null; pendingPaymentAll?: number;
    lateDoctors?: number; paymentFailures24h?: number; clinicCancellations24h?: number;
    cancelledByPatientToday?: number; cancelledByClinicToday?: number };
  byStage: { stage: string; count: number }[];
  alerts: LiveAlert[];
  support: { waitingHuman: number; withHuman: number | null; botResolvedToday: number | null; handedOffToday: number | null };
  partners: { live: number | null; inReview: number; paused: number | null; reviewFlags: number; providersOnShift: number | null };
};

// ---- support
export type ThreadStatus = 'bot' | 'waiting_human' | 'with_human' | 'resolved';
export type SupportMessage = { id: ID; threadId: ID; from: 'user' | 'bot' | 'agent' | 'system'; body: string; meta: Record<string, unknown> | null; at: ISO; authorName?: string };
export type SupportThreadRow = {
  id: ID; userId: ID; userName: string; userPhone: string | null; bookingId: ID | null; bookingCode: string | null;
  status: ThreadStatus; assignedTo: ID | null; assignedToName: string | null; priority: 'low' | 'normal' | 'high' | 'urgent';
  subject: string; lastMessage: string; lastMessageAt: ISO; waitingSince: ISO | null; firstResponseAt: ISO | null; createdAt: ISO;
  slaDueAt: ISO | null;
};
export type SupportThreadDetail = {
  thread: SupportThreadRow; messages: SupportMessage[];
  botSummary: { summary: string; handoffReason: string | null; confidence: number | null } | null;
  booking: (Pick<Booking, 'id' | 'code' | 'status' | 'type' | 'mode' | 'startsAt' | 'hospitalName' | 'providerName' | 'totalPaise'> & { refundablePaise: number }) | null;
};

// ---- settlements
export type SettlementStatus = 'draft' | 'approved' | 'paid' | 'on_hold';
export type Settlement = {
  id: ID; hospitalId: ID; hospitalName: string; periodFrom: string; periodTo: string; bookings: number;
  grossPaise: number; commissionPaise: number; gstPaise: number; tcsPaise: number; tdsPaise: number; refundsPaise: number; netPaise: number;
  status: SettlementStatus; transferId: string | null; utr: string | null; paidAt: ISO | null; holdReason: string | null;
  approvedBy: string | null; createdAt: ISO;
  /** Manual adjustments (signed); net already includes them. */
  adjustmentsPaise?: number;
  /** Partner tax ids, frozen on the line for tax exports. */
  gstin: string; pan: string;
  /** Fees of taxable supplies in the line (TCS base) and refunds on them. 0 for exempt healthcare. */
  taxablePaise: number; taxableRefundsPaise: number;
  /** Commission tax invoice number, sequential per financial year, e.g. UH/CI/2026-27/0007. */
  invoiceNo: string;
};
export type SettlementTotals = Pick<Settlement, 'bookings' | 'grossPaise' | 'commissionPaise' | 'gstPaise' | 'tcsPaise' | 'tdsPaise' | 'refundsPaise' | 'netPaise'>;
export type SettlementPeriod = { periodFrom: string; periodTo: string; items: Settlement[]; totals: SettlementTotals; periods: { periodFrom: string; periodTo: string }[] };

// ---- diet videos
export type DietVideo = {
  id: ID; title: string; dishName: string; region: string; dietTags: string[]; youtubeId: string;
  durationSec: number; steps: string[]; published: boolean; updatedAt: ISO | null;
};
export type DietVideoInput = Omit<DietVideo, 'id' | 'updatedAt'>;

// ---- settings
export type PlatformSettings = {
  platform_fee_paise: number;
  commission_default_bps: number;
  tds_bps: number;
  full_refund_hours: number;
  half_refund_hours: number;
  free_reschedule_hours: number;
  support_refund_cap_paise: number;
  bot_refund_cap_paise: number;
};

// ---- audit
export type AuditEntry = {
  id: ID; actorUserId: ID; actorName: string; actorRole: Role; action: string; entity: string; entityId: ID;
  before: unknown; after: unknown; reason: string | null; ip: string; at: ISO;
};
export type AuditFilters = { entity?: string; actor?: string; action?: string; cursor?: string; limit?: number };
