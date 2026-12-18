// Typed API surface, written strictly from docs/CONTRACT.md §4 and §7.
// When services/api/openapi.json lands, regenerate/align these types against it.
import type { BookingMode, BookingStatus, BookingType, Quote, RefundDecision } from '@uh/shared';

export type ID = string;
export type ISODate = string; // UTC ISO-8601

export type ApiErrorBody = { error: { code: string; message: string; field?: string; [k: string]: unknown } };
export type Page<T> = { items: T[]; nextCursor: string | null };

// ── Auth ──────────────────────────────────────────────────────────────
export type OtpChannel = 'whatsapp' | 'email';
export type OtpSendReq = { target: string; channel: OtpChannel };
export type OtpSendRes = { challengeId: ID; channel: OtpChannel; maskedTarget: string; resendAfterSec: number; expiresInSec: number };
export type OtpVerifyReq = { challengeId: ID; code: string };
export type User = {
  id: ID;
  phone: string | null;
  email: string | null;
  name: string | null;
  role: 'customer';
  gender?: Gender | null;
  dob?: string | null;
  city?: string | null;
  createdAt: ISODate;
};
export type AuthTokens = { access: string; refresh: string };
export type OtpVerifyRes = AuthTokens & { user: User; isNew: boolean };
export type MePatch = Partial<Pick<User, 'name' | 'email' | 'gender' | 'dob' | 'city'>>;

// ── Customer data ─────────────────────────────────────────────────────
export type Gender = 'female' | 'male' | 'other';
export type Relation = 'self' | 'mother' | 'father' | 'spouse' | 'child' | 'other';
export type Patient = { id: ID; name: string; relation: Relation; gender: Gender; dob: string; bloodGroup?: string | null };
export type PatientInput = Omit<Patient, 'id'>;
export type Address = {
  id: ID; label: string; line1: string; line2?: string | null; area: string; city: string; pincode: string; lat?: number | null; lng?: number | null;
};
export type AddressInput = Omit<Address, 'id'>;
export type Consents = { shareReports: boolean; whatsappUpdates: boolean };

export type Specialty = { id: ID; name: string; slug: string; icon?: string | null };

export type HospitalSummary = { id: ID; name: string; area: string; city: string; distanceKm?: number | null; type: 'hospital' | 'clinic' | 'lab' | 'diet_center'; doctorCount?: number; hasLab?: boolean };
export type Branch = { id: ID; name: string; line1: string; area: string; city: string; pincode: string; lat: number; lng: number; phone: string };

export type ProviderKind = 'doctor' | 'dietitian';
export type ProviderSummary = {
  id: ID;
  kind: ProviderKind;
  name: string;
  qualification: string;
  experienceYears: number;
  gender: Gender;
  languages: string[];
  specialties: string[];
  photoUrl?: string | null;
  clinicFeePaise: number | null; // null = no clinic visits
  videoFeePaise: number | null; // null = no video calls
  ratingAvg: number;
  ratingCount: number;
  hospital: HospitalSummary;
  nextSlot: { startsAt: ISODate; mode: 'clinic' | 'video' } | null;
};
export type Provider = ProviderSummary & {
  registrationNo: string;
  about: string;
  freeFollowUpDays: number;
  branch: Branch | null;
  status: 'active' | 'on_leave' | 'inactive';
};

export type Slot = { startsAt: ISODate; endsAt: ISODate; available: boolean };
export type SlotsRes = { date: string; mode: string; slots: Slot[] };

export type LabTest = {
  id: ID; hospitalId: ID; labName: string; name: string; code: string; includes: string[]; sampleType: string;
  fastingHours: number; pricePaise: number; homeCollection: boolean; tatHours: number; isPackage?: boolean;
};

export type SearchType = 'doctor' | 'lab' | 'diet' | 'all';
export type SearchSort = 'relevance' | 'distance' | 'fee_low' | 'fee_high' | 'rating' | 'next_available';
export type SearchParams = {
  q?: string; type?: SearchType; lat?: number; lng?: number; specialty?: string; mode?: 'clinic' | 'video';
  gender?: Gender; language?: string; feeMax?: number; availableToday?: boolean; sort?: SearchSort; cursor?: string; limit?: number;
};
export type SearchResult =
  | { kind: 'provider'; provider: ProviderSummary }
  | { kind: 'lab_test'; test: LabTest }
  | { kind: 'hospital'; hospital: HospitalSummary };
export type SearchRes = Page<SearchResult> & { total: number };

export type HomeRes = {
  user: User;
  upcoming: BookingSummary | null;
  quickActions: { key: 'doctor' | 'lab' | 'diet' | 'reports'; label: string }[];
  specialties: Specialty[];
  hospitals: HospitalSummary[];
  dietCard: { title: string; subtitle: string; hasPlan: boolean } | null;
  unreadNotifications: number;
};

// ── Bookings ──────────────────────────────────────────────────────────
export type PayMode = 'online' | 'at_clinic';
export type QuoteReq = {
  type: BookingType; mode: BookingMode; patientId: ID; startsAt: ISODate; payMode: PayMode;
  providerId?: ID; labTestIds?: ID[]; hospitalId?: ID;
};
export type QuoteRes = Quote & { followUpOfId?: ID | null; refundPolicy: string };
export type CreateBookingReq = QuoteReq & { addressId?: ID; notes?: string };
export type PaymentOrder = { razorpayOrderId: string; amountPaise: number; currency: 'INR'; keyId: string; testMode: boolean };
export type CreateBookingRes = { booking: Booking; payment: PaymentOrder | null };

export type BookingSummary = {
  id: ID; code: string; type: BookingType; mode: BookingMode; status: BookingStatus;
  startsAt: ISODate; endsAt: ISODate;
  title: string; // provider name or test names
  subtitle: string; // specialty · hospital
  patient: Pick<Patient, 'id' | 'name' | 'relation'>;
  fastingHours?: number | null;
  hasPrescription: boolean; hasReport: boolean;
};

export type BookingEvent = { id: ID; from: BookingStatus | null; to: BookingStatus; actorRole: string; reason?: string | null; at: ISODate };
export type Payment = { id: ID; status: 'created' | 'authorized' | 'captured' | 'failed' | 'refunded' | 'partially_refunded'; amountPaise: number; method: string | null; capturedAt: ISODate | null };
export type Refund = { id: ID; amountPaise: number; status: 'pending' | 'processed' | 'failed'; utr?: string | null; createdAt: ISODate };

export type Booking = BookingSummary & {
  hospital: HospitalSummary; branch: Branch | null; provider: ProviderSummary | null; labTests: LabTest[];
  address: Address | null; payMode: PayMode;
  feePaise: number; platformFeePaise: number; discountPaise: number; totalPaise: number;
  notes: string | null; cancelReason: string | null; cancelledBy: string | null;
  followUpOfId: ID | null; rescheduledFromId: ID | null; rescheduledToId: ID | null; rescheduleCount: number;
  tokenNo: number | null; queuePosition: number | null;
  videoRoomId: string | null;
  collector: { name: string; phone: string; etaMin: number | null; idVerified: boolean } | null;
  events: BookingEvent[];
  payment: Payment | null; refund: Refund | null;
  prescriptionId: ID | null; reportId: ID | null; dietPlanId: ID | null;
  reviewed: boolean;
  createdAt: ISODate;
};

export type CancelReq = { reason: string };
export type CancelPreviewRes = { refund: RefundDecision; canCancel: boolean };
export type CancelRes = { booking: Booking; refund: RefundDecision };
export type RescheduleReq = { startsAt: ISODate };
export type RescheduleRes = { booking: Booking; free: boolean };
export type ReviewReq = { rating: 1 | 2 | 3 | 4 | 5; text?: string };
export type VideoTokenRes = { roomId: string; token: string; provider: 'test' | string; opensAt: ISODate; expiresAt: ISODate };

// ── Reports, prescriptions ───────────────────────────────────────────
export type ReportItem = {
  id: ID; kind: 'lab' | 'prescription' | 'diet_plan'; title: string; source: string; date: ISODate;
  patient: Pick<Patient, 'id' | 'name' | 'relation'>; bookingId: ID;
  status: 'processing' | 'ready';
  summary?: { inRange: number; flagged: number; total: number } | null;
  sharedWith?: string[];
};
export type FileUrlRes = { url: string; expiresAt: ISODate };
export type Medicine = { name: string; dose: string; frequency: string; days: number | null; notes?: string | null };
export type Prescription = {
  id: ID; bookingId: ID; diagnosis: string; medicines: Medicine[]; advice: string; tests: string[];
  followUpInDays: number | null; signedAt: ISODate;
  provider: Pick<ProviderSummary, 'id' | 'name' | 'qualification'> & { registrationNo: string; specialty: string };
  hospital: Pick<HospitalSummary, 'id' | 'name'>; patient: Pick<Patient, 'id' | 'name' | 'relation'>; mode: BookingMode;
};

// ── Notifications ────────────────────────────────────────────────────
export type NotificationKind =
  | 'booking_confirmed' | 'reminder' | 'video_room_open' | 'collector_on_way' | 'report_ready' | 'prescription_ready'
  | 'refund_sent' | 'booking_cancelled_by_clinic' | 'follow_up_due' | 'general';
export type AppNotification = {
  id: ID; kind: NotificationKind; title: string; body: string;
  data: { path?: string; bookingId?: ID; reportId?: ID; prescriptionId?: ID; providerId?: ID; [k: string]: unknown };
  readAt: ISODate | null; sentAt: ISODate;
};
export type ReadNotificationsReq = { ids?: ID[] }; // empty = mark all

// ── Diet ─────────────────────────────────────────────────────────────
export type DietGoal = 'stay_healthy' | 'manage_sugar' | 'lose_weight' | 'heart_care';
export type DietType = 'veg' | 'egg' | 'nonveg' | 'vegan' | 'jain';
export type DietPreference = { goal: DietGoal; type: DietType; region: string; allergies: string[]; mealsPerDay: number };
export type DietVideo = {
  id: ID; title: string; dishName: string; region: string; dietTags: string[]; youtubeId: string; durationSec: number;
  steps: string[]; cookMinutes?: number; coversDays?: number;
};
export type DietMeal = { slot: 'breakfast' | 'lunch' | 'snack' | 'dinner'; dish: string; videoId: ID | null; videoMinutes: number | null };
export type DietDay = { day: 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'; meals: DietMeal[] };
export type DietPlanRes = {
  preference: DietPreference; isSample: boolean; week: DietDay[]; mealPrep: DietVideo | null;
  dietitian: Pick<ProviderSummary, 'id' | 'name' | 'videoFeePaise' | 'photoUrl'> | null;
};

// ── Support ──────────────────────────────────────────────────────────
export type SupportStatus = 'bot' | 'waiting_human' | 'with_human' | 'resolved';
export type SupportMessage = {
  id: ID; from: 'user' | 'bot' | 'agent' | 'system'; body: string; at: ISODate;
  meta?: { card?: { kind: 'refund'; bookingCode: string; amountPaise: number; status: string; utr?: string | null } | { kind: 'booking'; bookingId: ID; title: string; status: BookingStatus }; quickReplies?: string[]; etaMin?: number };
};
export type SupportThread = { id: ID; status: SupportStatus; bookingId: ID | null; messages: SupportMessage[]; createdAt: ISODate };
export type NewThreadReq = { bookingId?: ID; body?: string };
export type NewMessageReq = { body: string; intent?: 'human' };

export type DeleteMeRes = { scheduledFor: ISODate };
export type DeviceReq = { expoToken: string; platform: string };

// Test-mode only (API in test mode).
export type TestPaymentCompleteReq = { bookingId: ID; razorpayOrderId: string; outcome?: 'success' | 'failure' };
export type TestPaymentCompleteRes = { booking: Booking };
