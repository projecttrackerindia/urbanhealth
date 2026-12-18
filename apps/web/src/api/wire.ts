// Wire formats as served by services/api (openapi.json + route handlers). The UI never touches
// these directly: endpoints.ts adapts them to the view types in types.ts.
import type { BookingMode, BookingStatus, BookingType, Role } from '@uh/shared';

export type WPage<T> = { items: T[]; nextCursor: string | null };

export type WBooking = {
  id: string; code: string; type: BookingType; mode: BookingMode; status: BookingStatus; statusLabel?: string;
  patientId: string; customerId: string; hospitalId: string; branchId: string | null; providerId: string | null;
  labTestIds: string[]; startsAt: string; endsAt: string; addressId?: string | null; payMode: 'online' | 'at_clinic';
  feePaise: number; platformFeePaise: number; discountPaise: number; totalPaise: number; paidAtClinic: boolean;
  notes: string | null; cancelReason: string | null; cancelledBy: string | null; followUpOfId: string | null; rescheduledFromId: string | null;
  rescheduleCount?: number; tokenNo: number | null; videoRoomId: string | null; collectorUserId: string | null; collectorEtaMin?: number | null; createdAt: string;
  patient?: { id: string; name: string; relation: string };
  provider?: { id: string; name: string; kind: string; qualification: string; photoUrl: string | null } | null;
  hospital?: { id: string; name: string; area: string; city: string };
  labTests?: { id: string; name: string; priceP: number }[];
  nextActions?: BookingStatus[];
  // endpoint-specific extras
  customerPhone?: string | null; collector?: { id: string; name: string } | null;
  address?: { line1: string; line2?: string | null; area: string; city: string; pincode: string; lat?: number | null; lng?: number | null } | null;
  canSeeHistory?: boolean; patientGender?: 'male' | 'female' | 'other' | null; patientDob?: string | null; fastingHours?: number;
};
export type WAffected = { id: string; code: string; startsAt: string; mode: string; status: BookingStatus; patientName: string };
export type WUser = { id: string; phone: string | null; email: string | null; name: string | null; role: Role; hospitalId: string | null; gender?: string | null; dob?: string | null; city?: string | null; profileComplete?: boolean };
export type WMe = WUser & { hospital: { id: string; name: string; status: string; type: string } | null };
export type WOtpSend = { challengeId: string; channel: 'whatsapp' | 'email'; deliveredTo: string; expiresAt: string; resendAfterSec: number };
export type WAuth = { access: string; refresh?: string; accessExpiresIn?: number; user: WUser; isNew: boolean };
export type WScheduleRow = { id?: string; weekday: number; start: string; end: string; mode: 'clinic' | 'video'; slotMinutes: number; perSlot: number; branchId: string | null };
export type WLeave = { id: string; from: string; to: string; reason: string | null };
export type WSchedule = { week: WScheduleRow[]; leaves: WLeave[] };
export type WLeaveResult = WLeave & { cancelledBookingIds: string[] };
export type WLeaveItem = WLeave & { started: boolean; createdAt: string };
export type WSlot = { startsAt: string; endsAt: string; mode: BookingMode; branchId: string | null; capacity: number; booked: number; available: boolean };
export type WStaff = { id: string; name: string | null; phone: string | null; email: string | null; role: Role; status: 'active' | 'disabled'; createdAt: string };
export type WSettlement = {
  id: string; hospitalId: string; periodFrom: string; periodTo: string; grossPaise: number; commissionPaise: number; gstPaise: number; tcsPaise: number; tdsPaise: number;
  refundsPaise: number; adjustmentsPaise?: number; netPaise: number; bookingCount?: number; bookings?: number; status: 'draft' | 'approved' | 'paid' | 'on_hold';
  holdReason?: string | null; utr?: string | null; paidAt?: string | null; hospitalName?: string | null; transferId?: string | null;
};
export type WPayouts = WPage<WSettlement> & { unsettledPaise: number };
export type WDashboard = {
  hospital: { name: string; status: string; reviewFlag?: boolean };
  today: { bookings: number; byStatus: Record<string, number> };
  weekGrossPaise: number; unsettledPaise: number;
  lastSettlement: { id: string; periodFrom: string; netPaise: number; status: string } | null; rating: number | null;
};
export type WOnboarding = {
  hospital: { id: string; name: string; slug: string; type: string; status: string; city: string; area: string; gstin: string | null; pan: string | null; bankLinked: boolean; bankLast4?: string | null; bankName?: string | null; rejectReason: string | null; commissionBps: number };
  steps: { step: number; key: string; title: string; done: boolean }[];
  drafts?: Record<string, Record<string, unknown>>;
  documents: { id: string; kind: string; fileName: string | null; status: string; expiresAt: string | null; note: string | null }[];
};
export type WPresign = { key: string; uploadUrl: string; method: 'PUT'; headers: Record<string, string>; expiresInSec: number };
export type WDeskPatient = { id: string; name: string; relation: string; gender: string | null; dob: string | null; visitsHere?: number; lastVisitHere?: string | null };
export type WDeskLookup = {
  exists: boolean; consent: boolean; customer: { maskedName: string | null; id?: string; name?: string | null; phone?: string | null } | null;
  items: WDeskPatient[]; hiddenFamilyMembers?: number; nextCursor: null;
};
export type WQueue = { date: string; counts: Record<string, number>; items: WBooking[]; nextCursor: null };
export type WHistory = {
  patient: { id: string; name: string; gender: string | null; dob: string | null; bloodGroup?: string | null };
  visits: { id: string; code: string; startsAt: string; mode: string }[];
  prescriptions: { id: string; diagnosis: string; medicines: { name: string }[]; provider: string; signedAt: string }[];
  labReports: { id: string; bookingCode: string; summary: { inRange?: number; flagged?: number; flaggedTests?: string[] } | null; releasedAt: string | null }[];
  dietPlans: { id: string; goals: string; createdAt: string }[];
};
export type WProvider = {
  id: string; hospitalId: string; userId: string | null; kind: 'doctor' | 'dietitian'; name: string; qualification: string; registrationNo: string;
  experienceYears: number; gender: 'male' | 'female' | 'other'; languages: string[]; specialtyIds: string[]; about: string | null; photoUrl: string | null;
  clinicFeePaise: number; videoFeePaise: number; freeFollowUpDays: number; status: 'active' | 'on_leave' | 'inactive'; ratingAvg: number; ratingCount: number;
};
export type WLabTest = { id: string; name: string; code: string; includes: string[]; sampleType: string; fastingHours: number; priceP: number; homeCollection: boolean; tatHours: number; active?: boolean };

// ---- Front desk Calendar / Patients / Billing (proposed to the API lane; see README)
/** GET /desk/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD&providerId= : bookings in range (IST days, inclusive) plus each provider's weekly hours. */
export type WDeskCalendar = { from: string; to: string; items: WBooking[]; schedules: { providerId: string; week: WScheduleRow[] }[]; nextCursor: null };
/** GET /desk/patients/recent?q= : patients with at least one booking at this hospital (newest visit first). */
export type WRecentPatient = { id: string; name: string; relation: string; gender: string | null; dob: string | null; customerPhone: string | null; visits: number; lastVisitAt: string | null; nextBookingAt: string | null };
/** GET /desk/billing?date=YYYY-MM-DD : pay-at-clinic money for the day. */
export type WDeskBilling = {
  date: string;
  totals: { collectedPaise: number; cashPaise: number; upiPaise: number; cardPaise: number; pendingPaise: number; onlinePaise: number };
  items: { bookingId: string; code: string; patientName: string; providerName: string | null; startsAt: string; status: string; totalPaise: number; payMode: 'online' | 'at_clinic'; paid: boolean; method: 'cash' | 'upi' | 'card' | null; collectedAt: string | null }[];
  nextCursor: null;
};
