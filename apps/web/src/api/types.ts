// Typed API surface, written strictly from docs/CONTRACT.md §4 and §7.
// List endpoints use cursor pagination: `{ items, nextCursor }`.
import type { BookingMode, BookingStatus, BookingType, Role } from '@uh/shared';

export type ID = string;
export type ISO = string; // UTC ISO-8601 timestamp
export type Paise = number;

export type Page<T> = { items: T[]; nextCursor: string | null; total?: number };
export type ErrorBody = { error: { code: string; message: string; field?: string; details?: unknown } };

export type User = {
  id: ID; phone?: string | null; email?: string | null; name: string; role: Role;
  hospitalId?: ID | null; hospitalName?: string | null; status: 'active' | 'disabled'; createdAt: ISO;
};

export type OtpChannel = 'whatsapp' | 'email';
export type OtpSendResult = { challengeId: ID; channel: OtpChannel; resendAfterSec: number; expiresInSec: number; deliveredTo?: string };
export type OtpVerifyResult = { access: string; refresh?: string; user: User; isNew: boolean };

export type HospitalType = 'hospital' | 'clinic' | 'lab' | 'diet_center';
export type HospitalStatus = 'draft' | 'in_review' | 'live' | 'paused' | 'rejected';
export type Hospital = {
  id: ID; name: string; slug: string; type: HospitalType; status: HospitalStatus; gstin?: string | null; pan?: string | null;
  bankAccountRef?: string | null; commissionBps: number; city: string; area: string; lat?: number; lng?: number;
  about?: string; photos?: string[]; review?: boolean; createdAt: ISO; branchCount?: number;
};
export type Branch = { id: ID; hospitalId: ID; name: string; line1: string; area: string; city: string; pincode: string; phone: string };

export type DocumentKind = 'clinical_establishment' | 'lab_accreditation' | 'gst' | 'pan' | 'cancelled_cheque' | 'agreement';
export type DocumentStatus = 'uploaded' | 'verified' | 'rejected';
export type PartnerDocument = { id: ID; hospitalId: ID; kind: DocumentKind; fileKey: string; fileName?: string; status: DocumentStatus; expiresAt?: ISO | null; note?: string | null; uploadedAt: ISO };

export type ProviderKind = 'doctor' | 'dietitian';
export type ProviderStatus = 'active' | 'on_leave' | 'inactive';
export type Provider = {
  id: ID; hospitalId: ID; userId?: ID | null; kind: ProviderKind; name: string; qualification: string; registrationNo: string;
  experienceYears: number; gender: 'male' | 'female' | 'other'; languages: string[]; specialtyIds: ID[]; about?: string;
  photoUrl?: string | null; clinicFeePaise: Paise; videoFeePaise: Paise; freeFollowUpDays: number; status: ProviderStatus;
  ratingAvg: number; ratingCount: number;
};
export type ProviderInput = Omit<Provider, 'id' | 'hospitalId' | 'ratingAvg' | 'ratingCount' | 'userId' | 'photoUrl'>;
export type Specialty = { id: ID; name: string; slug: string };
export type Language = { code: string; name: string };

export type ScheduleMode = 'clinic' | 'video';
export type ScheduleBlock = { id?: ID; providerId?: ID; branchId?: ID | null; weekday: number; start: string; end: string; mode: ScheduleMode; slotMinutes: number; perSlot: number };
export type Leave = { id: ID; providerId: ID; from: ISO; to: ISO; reason: string; started?: boolean };

export type LabTest = { id: ID; hospitalId: ID; name: string; code: string; includes: string[]; sampleType: string; fastingHours: number; priceP: Paise; homeCollection: boolean; tatHours: number };
export type LabTestInput = Omit<LabTest, 'id' | 'hospitalId'>;

export type PatientBrief = { id: ID; name: string; phone?: string | null; gender?: 'male' | 'female' | 'other'; age?: number; relation?: string };

export type PayMode = 'online' | 'at_clinic';
export type Booking = {
  id: ID; code: string; type: BookingType; mode: BookingMode; status: BookingStatus;
  patient: PatientBrief; customerId: ID; hospitalId: ID; hospitalName: string; branchId?: ID | null;
  providerId?: ID | null; providerName?: string | null; labTestIds: ID[]; testNames?: string[];
  startsAt: ISO; endsAt: ISO; payMode: PayMode; paid: boolean; paymentMethod?: string | null;
  feePaise: Paise; platformFeePaise: Paise; discountPaise: Paise; totalPaise: Paise;
  notes?: string | null; reason?: string | null; cancelReason?: string | null; cancelledBy?: string | null;
  followUpOfId?: ID | null; rescheduledFromId?: ID | null; tokenNo?: number | null; videoRoomId?: string | null;
  collectorUserId?: ID | null; collectorName?: string | null; address?: string | null;
  visitCount?: number; hasConsent?: boolean; createdAt: ISO; checkedInAt?: ISO | null;
};
export type BookingEvent = { id: ID; bookingId: ID; from: BookingStatus | null; to: BookingStatus; actorUserId: ID | null; actorName?: string; actorRole: Role; reason?: string | null; forced?: boolean; at: ISO };
export type PaymentStatus = 'created' | 'authorized' | 'captured' | 'failed' | 'refunded' | 'partially_refunded';
export type Payment = { id: ID; bookingId: ID; gateway: 'razorpay' | 'cash'; orderId: string; paymentId?: string | null; status: PaymentStatus; amountPaise: Paise; method: string; capturedAt?: ISO | null };
export type RefundStatus = 'pending' | 'processed' | 'failed';
export type Refund = { id: ID; paymentId: ID; bookingId: ID; bookingCode?: string; amountPaise: Paise; reason: string; initiatedBy: string; status: RefundStatus; gatewayRefundId?: string | null; utr?: string | null; createdAt: ISO };
export type BookingDetail = { booking: Booking; events: BookingEvent[]; payments: Payment[]; refunds: Refund[] };
/** A booking listed in a 409 `affected_bookings` error. */
export type AffectedBooking = { id: ID; code: string; startsAt: ISO; mode: string; status: import('@uh/shared').BookingStatus; patientName: string };

export type Medicine = { name: string; dose: string; frequency: string; days: number; notes?: string };
export type PrescriptionInput = { diagnosis: string; medicines: Medicine[]; advice: string; tests: string[]; followUpInDays?: number | null };
export type Prescription = PrescriptionInput & { id: ID; bookingId: ID; providerId: ID; patientId: ID; signedAt: ISO; pdfKey?: string };
export type DietMeal = { slot: string; items: string };
export type DietPlanInput = { goals: string; weekPlan: { day: string; meals: DietMeal[] }[]; videoIds: ID[] };
export type DietPlan = DietPlanInput & { id: ID; bookingId: ID; providerId: ID; patientId: ID };
export type HistoryItem = { id: ID; kind: 'prescription' | 'lab_report' | 'diet_plan' | 'visit'; title: string; date: ISO; summary?: string; flagged?: number };
export type PatientHistory = { patient: PatientBrief; items: HistoryItem[] };

export type LabFlag = { name: string; value: string; range: string };
export type LabReportSummary = { inRange: number; flagged: LabFlag[] };
export type LabReport = { id: ID; bookingId: ID; patientId: ID; fileKey: string; summary: LabReportSummary; status: 'processing' | 'ready'; releasedAt?: ISO | null };

export type SettlementStatus = 'draft' | 'approved' | 'paid' | 'on_hold';
export type Settlement = {
  id: ID; hospitalId: ID; hospitalName: string; periodFrom: ISO; periodTo: ISO; bookings: number; grossPaise: Paise; commissionPaise: Paise; gstPaise: Paise;
  tcsPaise: Paise; tdsPaise: Paise; refundsPaise: Paise; netPaise: Paise; status: SettlementStatus; transferId?: string | null; utr?: string | null; paidAt?: ISO | null; holdReason?: string | null;
};
export type SettlementLine = { bookingId: ID; code: string; date: ISO; feePaise: Paise; commissionBps: number; taxable: boolean; refundPaise: Paise };
export type SettlementDetail = { settlement: Settlement; lines: SettlementLine[] };
export type Payouts = { next: { amountPaise: Paise; date: ISO } | null; settlements: Settlement[]; unsettledPaise: Paise };

export type HospitalDashboard = {
  hospital: { name: string; status: HospitalStatus; reviewFlag?: boolean }; bookingsToday: number; checkedIn: number; noShows: number; revenueWeekPaise: Paise;
  doctorsToday: { providerId: ID; name: string; specialty: string; slots: number; booked: number; status: 'on_duty' | 'video_only' | 'on_leave' | 'off' }[];
  lab: { homeVisits: number; collected: number; reportsDue: number };
  nextPayout: { amountPaise: Paise; date: ISO } | null;
};
export type OnboardingStep = { step: number; key: string; title: string; done: boolean };
export type OnboardingState = {
  hospital: Hospital & { bankLinked: boolean; bankLast4?: string | null; bankName?: string | null; rejectReason?: string | null };
  steps: OnboardingStep[]; completed: number[]; documents: PartnerDocument[];
  /** Save-for-later drafts kept by the API per step (bank numbers are stripped server-side). */
  drafts: Record<number, Record<string, unknown>>;
};
export type Staff = User & { invitedAt?: ISO };
export type QueueResponse = { providers: { id: ID; name: string; kind: ProviderKind; specialty: string }[]; bookings: Booking[] };
export type Slot = { startsAt: ISO; endsAt: ISO; left: number };
export type DeskLookup = {
  exists: boolean; consent: boolean; maskedName: string | null; customerName: string | null;
  patients: (PatientBrief & { visitsHere?: number; lastVisitHere?: ISO | null })[]; hiddenFamilyMembers: number;
};
export type DietVideo = { id: ID; title: string; dishName: string; region: string; dietTags: string[]; youtubeId: string; durationSec: number };
export type RecentPatient = PatientBrief & { visits: number; lastVisitAt: ISO | null; nextBookingAt: ISO | null };
