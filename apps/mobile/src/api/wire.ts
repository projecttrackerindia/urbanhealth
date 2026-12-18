// Wire types: exactly what services/api sends and accepts (services/api/openapi.json + its route sources).
// Where @uh/shared has a zod schema we infer from it; routes without a response schema are typed by hand
// from services/api/src/routes/*.ts. Screens never use these directly — src/api/adapt.ts maps them.
import type { z } from 'zod';
import type {
  AuthResponse, BookingCreateResponse, BookingDTO, BookingBody, OtpSendResponse, QuoteDTO, RefundPreview, SlotDTO, UserDTO,
} from '@uh/shared';

export type WUser = z.infer<typeof UserDTO>;
export type WAuth = z.infer<typeof AuthResponse>;
export type WOtpSend = z.infer<typeof OtpSendResponse>;
export type WSlot = z.infer<typeof SlotDTO>;
export type WQuote = z.infer<typeof QuoteDTO>;
/** List items also carry the documents a visit produced (being added to GET /v1/bookings; optional until then). */
export type WBooking = z.infer<typeof BookingDTO> & { prescriptionId?: string | null; dietPlanId?: string | null; labReportId?: string | null };
export type WBookingBody = z.input<typeof BookingBody>;
export type WBookingCreate = z.infer<typeof BookingCreateResponse>;
export type WRefundPreview = z.infer<typeof RefundPreview>;
export type WPage<T> = { items: T[]; nextCursor: string | null };

export type WConsents = { whatsapp: boolean; shareReports: boolean; marketing: boolean };
export type WPatient = { id: string; name: string; relation: string; gender: string | null; dob: string | null; bloodGroup: string | null };
export type WAddress = { id: string; label: string; line1: string; line2?: string | null; area: string; city: string; pincode: string; lat?: number | null; lng?: number | null };
export type WSpecialty = { id: string; name: string; slug: string; icon: string | null };
export type WHospitalMini = { id: string; name: string; area: string; city: string };

export type WHome = {
  greetingName: string | null;
  upcoming: WBooking | null;
  quickActions: { key: string; label: string; route: string }[];
  specialties: WSpecialty[];
  dietCard: { hasPreferences: boolean; goal: string | null; video: { id: string; title: string; youtubeId: string; durationSec: number } | null };
  unreadNotifications: number;
};

/** GET /search item (services/api/src/services/search.ts). */
export type WProviderHit = {
  kind: 'doctor' | 'dietitian'; id: string; name: string; qualification: string; experienceYears: number; gender: string; languages: string[];
  specialties: string[]; photoUrl: string | null; clinicFeePaise: number | null; videoFeePaise: number | null; modes: string[];
  hospital: WHospitalMini; rank: number; distanceKm: number | null; nextSlotAt: string | null; rating: number | null; ratingCount: number; feePaise: number | null;
};
export type WLabHit = {
  kind: 'lab_test'; id: string; name: string; code: string; includes: string[]; sampleType: string; fastingHours: number; homeCollection: boolean;
  tatHours: number; hospital: WHospitalMini; rank?: number; distanceKm?: number | null; nextSlotAt?: null; rating?: null; feePaise: number;
};
export type WSearchHit = WProviderHit | WLabHit;
export type WSearch = WPage<WSearchHit> & { total: number };
export type WSearchSort = 'relevance' | 'distance' | 'next_slot' | 'rating' | 'fee';

export type WBranch = { id: string; name: string; line1: string; area: string; city: string; pincode?: string; lat: number; lng: number; phone: string | null };
export type WProvider = {
  id: string; kind: 'doctor' | 'dietitian'; name: string; qualification: string; registrationNo: string; experienceYears: number; gender: string; languages: string[];
  about: string | null; photoUrl: string | null; clinicFeePaise: number | null; videoFeePaise: number | null; freeFollowUpDays: number; status: 'active' | 'on_leave' | 'inactive';
  rating: number | null; ratingCount: number; specialties: { id: string; name: string; slug: string }[]; modes: string[]; nextSlotAt: string | null;
  hospital: WHospitalMini & { lat: number | null; lng: number | null; branches: WBranch[] };
  reviews: { rating: number; text: string | null; by: string; at: string }[];
};
export type WLabTest = Omit<WLabHit, 'rank' | 'distanceKm' | 'nextSlotAt' | 'rating' | 'kind'> & { kind?: 'lab_test' };
export type WSlots = { date: string; slots: WSlot[]; served?: boolean };

export type WTimelineEvent = { from: string | null; to: WBooking['status']; label: string; actorRole: string; reason: string | null; at: string };
export type WBookingDetail = WBooking & {
  timeline: WTimelineEvent[];
  payments: { id: string; status: string; amountPaise: number; refundedPaise: number; method: string | null; orderId: string; capturedAt: string | null }[];
  refunds: { id: string; amountPaise: number; status: string; reason: string | null; rule: string | null; utr: string | null; createdAt: string; processedAt: string | null }[];
  prescriptionId: string | null; dietPlanId: string | null;
  labReport: { id: string; status: string; summary: unknown } | null;
  review: { rating: number; text: string | null } | null;
  address: { id: string; label: string; line1: string; area: string; city: string; pincode: string } | null;
  branch: WBranch | null;
};
export type WCancelPreview = { preview: WRefundPreview };
export type WCancel = { booking: WBooking; refundPaise: number };
export type WVideoToken = { roomId: string; token: string; url: string | null; expiresAt: string; role: 'host' | 'guest' };
export type WTestComplete = { ok: true; paymentId: string; bookingStatus: WBooking['status'] };

export type WReport = {
  id: string; kind: 'lab_report' | 'prescription' | 'diet_plan'; patientId: string; title: string; source: string; bookingCode: string; date: string;
  summary: { inRange?: number; flagged?: number; medicines?: number; followUpInDays?: number | null; videos?: number } | null; hasFile: boolean;
};
export type WFileUrl = { url: string; expiresInSec: number };
export type WPrescription = {
  id: string; bookingId: string; bookingCode: string; diagnosis: string; advice: string | null; tests: string[]; followUpInDays: number | null; signedAt: string; hasPdf: boolean;
  medicines: { name: string; dose: string; frequency: string; days: number | null; notes?: string | null }[];
  provider: { id: string; name: string; qualification: string; registrationNo: string };
  hospital: WHospitalMini; patient: { id: string; name: string; gender: string | null; dob: string | null };
};
export type WNotification = { id: string; kind: string; title: string; body: string; data: Record<string, unknown> | null; readAt: string | null; createdAt: string };
export type WNotifications = WPage<WNotification> & { unread: number };

export type WDietPref = { goal: string; type: 'veg' | 'egg' | 'nonveg' | 'vegan' | 'jain'; region: string; allergies: string[]; mealsPerDay: number };
export type WDietVideo = { id: string; title: string; dishName: string; region: string; dietTags: string[]; youtubeId: string; youtubeUrl: string; thumbnailUrl: string; durationSec: number; steps: string[]; published: boolean };
export type WDietPlan = {
  id: string; patientId: string; bookingCode: string; goals: string; weekPlan: Record<string, { meal: string; items?: string[]; videoId?: string | null }[]>;
  provider: { id: string; name: string; photoUrl: string | null }; createdAt: string; hasPdf: boolean; videos: WDietVideo[];
};

export type WSupportMessage = { id: string; from: 'user' | 'bot' | 'agent' | 'system'; body: string; at: string };
export type WThread = { id: string; status: 'bot' | 'waiting_human' | 'with_human' | 'resolved'; bookingId: string | null; subject: string | null; priority: number; assignedTo: string | null; createdAt: string; updatedAt: string; messages?: WSupportMessage[] };
export type WThreadReply = { thread: WThread; bot: { reply: string; handoff: boolean } | null };

export type WHospitalAccess = { id: string; hospital: WHospitalMini; grantedAt: string; expiresAt: string | null };
