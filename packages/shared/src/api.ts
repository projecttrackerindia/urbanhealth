// Request/response schemas for the /v1 API. The API validates with these; apps may import them too.
import { z } from 'zod';
import { BOOKING_MODES, BOOKING_STATUSES, BOOKING_TYPES, ROLES } from './states';

const phone = z.string().regex(/^\+?[1-9]\d{9,14}$/, 'Phone number must be in international format, e.g. +919876543210');
const email = z.string().email().max(200).transform((s) => s.toLowerCase());
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const isoTime = z.string().datetime({ offset: true });
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');
const paise = z.number().int().min(0);
const boolish = z.union([z.boolean(), z.enum(['true', 'false', '1', '0'])]).transform((v) => v === true || v === 'true' || v === '1');

export const Gender = z.enum(['male', 'female', 'other']);
export const Relation = z.enum(['self', 'mother', 'father', 'spouse', 'child', 'other']);
export const RoleSchema = z.enum(ROLES);
export const BookingStatusSchema = z.enum(BOOKING_STATUSES);
export const BookingTypeSchema = z.enum(BOOKING_TYPES);
export const BookingModeSchema = z.enum(BOOKING_MODES);

export const ErrorBody = z.object({ error: z.object({ code: z.string(), message: z.string(), field: z.string().optional(), details: z.unknown().optional() }) });
export const PageQuery = z.object({ cursor: z.string().optional(), limit: z.coerce.number().int().min(1).max(100).default(20) });

// ---------- Auth ----------
export const OtpSendBody = z.object({
  target: z.union([phone, email]).describe('Phone (E.164) or email you sign in with'),
  channel: z.enum(['whatsapp', 'email']).default('whatsapp'),
  email: email.optional().describe('Where to email the code when target is a phone'),
});
export const OtpSendResponse = z.object({ challengeId: z.string(), channel: z.enum(['whatsapp', 'email']), deliveredTo: z.string(), expiresAt: z.string(), resendAfterSec: z.number() });
export const OtpVerifyBody = z.object({ challengeId: z.string().min(1), code: z.string().regex(/^\d{6}$/) });
export const RefreshBody = z.object({ refresh: z.string().min(10).optional() });
export const UserDTO = z.object({
  id: z.string(), phone: z.string().nullable(), email: z.string().nullable(), name: z.string().nullable(), role: RoleSchema,
  hospitalId: z.string().nullable(), gender: Gender.nullable(), dob: z.string().nullable(), city: z.string().nullable(), profileComplete: z.boolean(),
});
export const AuthResponse = z.object({ access: z.string(), refresh: z.string(), accessExpiresIn: z.number(), user: UserDTO, isNew: z.boolean() });
export const MePatch = z.object({ name: z.string().min(1).max(100).optional(), gender: Gender.optional(), dob: isoDate.optional(), email: email.nullable().optional(), city: z.string().max(80).optional() });
export const ConsentsBody = z.object({ whatsapp: z.boolean().optional(), shareReports: z.boolean().optional(), marketing: z.boolean().optional() });

// ---------- Customer ----------
export const PatientBody = z.object({ name: z.string().min(1).max(100), relation: Relation, gender: Gender.optional(), dob: isoDate.optional(), bloodGroup: z.string().max(5).optional() });
export const AddressBody = z.object({
  label: z.string().min(1).max(40), line1: z.string().min(1).max(200), line2: z.string().max(200).optional(), area: z.string().min(1).max(100),
  city: z.string().min(1).max(80), pincode: z.string().regex(/^\d{6}$/), lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional(),
});
export const SearchQuery = z.object({
  q: z.string().max(80).optional(),
  type: z.enum(['doctor', 'lab', 'diet', 'all']).default('all'),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  specialty: z.string().optional(),
  mode: z.enum(['clinic', 'video']).optional(),
  gender: Gender.optional(),
  language: z.string().max(10).optional(),
  feeMax: z.coerce.number().int().min(0).optional().describe('paise'),
  availableToday: boolish.optional(),
  sort: z.enum(['relevance', 'distance', 'next_slot', 'rating', 'fee']).default('relevance'),
  city: z.string().optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export const SlotDTO = z.object({ startsAt: z.string(), endsAt: z.string(), mode: z.enum(['clinic', 'video', 'home', 'lab_visit']), branchId: z.string().nullable(), capacity: z.number(), booked: z.number(), available: z.boolean() });
export const ProviderSlotsQuery = z.object({ date: isoDate, mode: z.enum(['clinic', 'video']).optional() });
export const LabSlotsQuery = z.object({ date: isoDate, mode: z.enum(['home', 'lab_visit']).default('home'), pincode: z.string().regex(/^\d{6}$/).optional() });

export const BookingBody = z.object({
  type: BookingTypeSchema,
  mode: BookingModeSchema,
  patientId: z.string().min(1),
  providerId: z.string().optional(),
  labTestIds: z.array(z.string()).max(20).optional(),
  startsAt: isoTime,
  addressId: z.string().optional(),
  payMode: z.enum(['online', 'at_clinic']).default('online'),
  notes: z.string().max(500).optional(),
});
export const QuoteDTO = z.object({ feePaise: paise, platformFeePaise: paise, discountPaise: paise, totalPaise: paise, freeFollowUp: z.boolean(), slot: SlotDTO, hospitalId: z.string() });
export const BookingDTO = z.object({
  id: z.string(), code: z.string(), type: BookingTypeSchema, mode: BookingModeSchema, status: BookingStatusSchema, statusLabel: z.string(),
  patientId: z.string(), customerId: z.string(), hospitalId: z.string(), branchId: z.string().nullable(), providerId: z.string().nullable(),
  labTestIds: z.array(z.string()), startsAt: z.string(), endsAt: z.string(), addressId: z.string().nullable(), payMode: z.enum(['online', 'at_clinic']),
  feePaise: paise, platformFeePaise: paise, discountPaise: paise, totalPaise: paise, paidAtClinic: z.boolean(), notes: z.string().nullable(),
  cancelReason: z.string().nullable(), cancelledBy: z.string().nullable(), followUpOfId: z.string().nullable(), rescheduledFromId: z.string().nullable(),
  rescheduleCount: z.number(), tokenNo: z.number().nullable(), isExtra: z.boolean().optional(), clinicPayMethod: z.string().nullable().optional(), videoRoomId: z.string().nullable(), collectorUserId: z.string().nullable(), collectorEtaMin: z.number().nullable(),
  createdAt: z.string(),
  patient: z.object({ id: z.string(), name: z.string(), relation: z.string() }).optional(),
  provider: z.object({ id: z.string(), name: z.string(), kind: z.string(), qualification: z.string(), photoUrl: z.string().nullable() }).nullable().optional(),
  hospital: z.object({ id: z.string(), name: z.string(), area: z.string(), city: z.string() }).optional(),
  labTests: z.array(z.object({ id: z.string(), name: z.string(), priceP: z.number() })).optional(),
  nextActions: z.array(BookingStatusSchema).optional(),
  prescriptionId: z.string().nullable().optional(),
  dietPlanId: z.string().nullable().optional(),
  labReportId: z.string().nullable().optional().describe('Set once the lab report is ready to view'),
});
export const PaymentInit = z.object({ razorpayOrderId: z.string(), keyId: z.string(), amountPaise: paise, currency: z.literal('INR'), mode: z.enum(['test', 'live']) });
export const BookingCreateResponse = z.object({ booking: BookingDTO, payment: PaymentInit.nullable() });
export const BookingListQuery = PageQuery.extend({ status: z.enum(['upcoming', 'past', 'all']).default('all'), patientId: z.string().optional() });
export const CancelBody = z.object({ reason: z.string().max(300).default('Cancelled by patient') });
export const CancelQuery = z.object({ preview: boolish.optional() });
export const RefundPreview = z.object({ refundPaise: paise, percent: z.union([z.literal(0), z.literal(50), z.literal(100)]), includesPlatformFee: z.boolean(), rule: z.string(), paidPaise: paise, payMode: z.string(), startsAt: z.string() });
export const RescheduleBody = z.object({ startsAt: isoTime });
export const ReviewBody = z.object({ rating: z.number().int().min(1).max(5), text: z.string().max(1000).optional() });
export const PaymentTestCompleteBody = z.object({ bookingId: z.string(), outcome: z.enum(['captured', 'failed']).default('captured'), method: z.string().default('upi') });
export const PaymentVerifyBody = z.object({ razorpayOrderId: z.string(), razorpayPaymentId: z.string(), razorpaySignature: z.string() });
export const DeviceBody = z.object({ expoToken: z.string().min(10).max(200), platform: z.enum(['ios', 'android', 'web']).optional() });
export const NotificationsReadBody = z.object({ ids: z.array(z.string()).max(200).optional(), all: z.boolean().optional() });
export const DietPreferenceBody = z.object({ goal: z.string().min(1).max(100), type: z.enum(['veg', 'egg', 'nonveg', 'vegan', 'jain']), region: z.string().max(60), allergies: z.array(z.string().max(40)).max(20).default([]), mealsPerDay: z.number().int().min(1).max(8).default(3) });
export const DietVideosQuery = PageQuery.extend({ q: z.string().max(80).optional(), tag: z.string().max(40).optional(), region: z.string().optional() });
export const ReportsQuery = z.object({ patientId: z.string().optional() });

// ---------- Support ----------
export const SupportThreadBody = z.object({ bookingId: z.string().optional(), message: z.string().min(1).max(2000), subject: z.string().max(120).optional() });
export const SupportMessageBody = z.object({ body: z.string().min(1).max(2000) });

// ---------- Uploads ----------
export const PresignBody = z.object({ purpose: z.enum(['partner_document', 'lab_report', 'provider_photo', 'hospital_photo']), contentType: z.enum(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']), fileName: z.string().max(200).optional() });

// ---------- Hospital ----------
export const PartnerSignupBody = z.object({
  hospitalName: z.string().min(2).max(120), type: z.enum(['hospital', 'clinic', 'lab', 'diet_center']), adminName: z.string().min(1).max(100),
  phone, email: email.optional(), city: z.string().min(2).max(80), area: z.string().min(2).max(100),
});
export const OnboardingStep1 = z.object({ name: z.string().min(2).max(120), type: z.enum(['hospital', 'clinic', 'lab', 'diet_center']), city: z.string(), area: z.string(), about: z.string().max(2000).optional(), phone: z.string().optional(), email: email.optional(), lat: z.number().optional(), lng: z.number().optional(),
  branch: AddressBody.omit({ label: true }).extend({ name: z.string().min(1), phone: z.string().optional() }).optional() });
export const OnboardingStep2 = z.object({ documents: z.array(z.object({ kind: z.enum(['clinical_establishment', 'lab_accreditation', 'gst', 'pan', 'cancelled_cheque', 'agreement']), fileKey: z.string(), fileName: z.string().optional(), expiresAt: isoDate.optional() })).min(1) });
export const OnboardingStep3 = z.object({ providerIds: z.array(z.string()).default([]), done: z.boolean().default(true) });
export const OnboardingStep4 = z.object({ offersLab: z.boolean(), homeCollection: z.boolean().default(false), homePincodes: z.array(z.string().regex(/^\d{6}$/)).default([]), labSlotMinutes: z.number().int().min(10).max(120).default(30), labPerSlot: z.number().int().min(1).max(50).default(3), homePerSlot: z.number().int().min(1).max(50).default(2) });
export const BankDetails = z.object({
  accountHolder: z.string().min(2).max(120),
  accountNumber: z.string().regex(/^\d{9,18}$/, 'Account number must be 9–18 digits'),
  ifsc: z.string().transform((s) => s.toUpperCase()).pipe(z.string().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'Invalid IFSC')),
});
export const OnboardingStep5 = z.object({ bank: BankDetails.optional().describe('Sent to Razorpay to create the Route linked account; only the account id, bank name and last 4 digits are stored'), gstin: z.string().regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'Invalid GSTIN'), pan: z.string().regex(/^[A-Z]{5}\d{4}[A-Z]$/, 'Invalid PAN'), bankAccountRef: z.string().regex(/^acc_[A-Za-z0-9]+$/, 'Razorpay linked account id (acc_...)').optional() });
export const OnboardingStep6 = z.object({ acceptAgreement: z.literal(true), signatoryName: z.string().min(2).max(100) });

export const ProviderBody = z.object({
  kind: z.enum(['doctor', 'dietitian']), name: z.string().min(2).max(100), qualification: z.string().min(2).max(200), registrationNo: z.string().min(2).max(50),
  experienceYears: z.number().int().min(0).max(70).default(0), gender: Gender, languages: z.array(z.string().max(10)).max(10).default(['en']),
  specialtyIds: z.array(z.string()).max(10).default([]), about: z.string().max(2000).optional(), photoUrl: z.string().url().optional(),
  clinicFeePaise: paise.default(0), videoFeePaise: paise.default(0), freeFollowUpDays: z.number().int().min(0).max(60).default(7),
  status: z.enum(['active', 'on_leave', 'inactive']).optional(), phone: phone.optional(), email: email.optional(),
});
export const ScheduleRow = z.object({ weekday: z.number().int().min(0).max(6), start: hhmm, end: hhmm, mode: z.enum(['clinic', 'video']), slotMinutes: z.number().int().min(5).max(120).default(15), perSlot: z.number().int().min(1).max(20).default(1), branchId: z.string().nullable().optional() })
  .refine((r) => r.start < r.end, { message: 'start must be before end', path: ['end'] });
export const ScheduleBody = z.object({ week: z.array(ScheduleRow).max(50) });
export const LeaveBody = z.object({ from: isoTime, to: isoTime, reason: z.string().max(200).optional() }).refine((l) => l.from < l.to, { message: 'from must be before to', path: ['to'] });
export const ApplyQuery = z.object({ apply: boolish.optional() });
export const LabTestBody = z.object({ name: z.string().min(2).max(120), code: z.string().min(1).max(30), includes: z.array(z.string().max(80)).max(100).default([]), sampleType: z.string().max(40), fastingHours: z.number().int().min(0).max(24).default(0), priceP: paise, homeCollection: z.boolean().default(true), tatHours: z.number().int().min(1).max(720).default(24), active: z.boolean().optional() });
export const StaffInviteBody = z.object({ name: z.string().min(1).max(100), phone: phone.optional(), email: email.optional(), role: z.enum(['hospital_admin', 'front_desk', 'doctor', 'dietitian', 'lab_staff', 'collector']), providerId: z.string().optional() })
  .refine((s) => s.phone || s.email, { message: 'Phone or email is required', path: ['phone'] });
export const HospitalBookingsQuery = PageQuery.extend({ q: z.string().max(80).optional(), providerId: z.string().optional(), date: isoDate.optional(), status: BookingStatusSchema.optional(), type: BookingTypeSchema.optional() });

// ---------- Desk / doctor / lab ----------
export const QueueQuery = z.object({ date: isoDate.optional(), providerId: z.string().optional() });
export const WalkInBody = z.object({ phone, name: z.string().min(1).max(100), extraToken: z.boolean().optional().describe('Today only: add past full slots (overbooking) with the next token number'), patientId: z.string().optional().describe('Existing family member from GET /desk/patients'), gender: Gender.optional(), providerId: z.string(), startsAt: isoTime.optional(), payMode: z.enum(['online', 'at_clinic']).default('at_clinic'), notes: z.string().max(500).optional() });
export const CheckInBody = z.object({ paidAtClinic: z.boolean().optional(), method: z.enum(['cash', 'upi', 'card']).optional().describe('How the patient paid at the clinic (default cash)') });
export const ReasonBody = z.object({ reason: z.string().max(300).optional() });
export const Medicine = z.object({ name: z.string().min(1).max(120), dose: z.string().max(60), frequency: z.string().max(60), days: z.number().int().min(0).max(365), notes: z.string().max(200).optional() });
export const PrescriptionBody = z.object({ diagnosis: z.string().min(1).max(500), medicines: z.array(Medicine).max(30), advice: z.string().max(2000).optional(), tests: z.array(z.string().max(120)).max(30).default([]), followUpInDays: z.number().int().min(1).max(365).optional() });
export const DietPlanBody = z.object({ goals: z.string().min(1).max(500), weekPlan: z.record(z.string(), z.array(z.object({ meal: z.string(), items: z.array(z.string()) }))), videoIds: z.array(z.string()).max(30).default([]) });
export const LabBookingsQuery = PageQuery.extend({ date: isoDate.optional(), status: BookingStatusSchema.optional() });
export const AssignBody = z.object({ collectorUserId: z.string(), etaMin: z.number().int().min(1).max(600).optional() });
export const LabStatusBody = z.object({ to: BookingStatusSchema, etaMin: z.number().int().min(1).max(600).optional(), reason: z.string().max(300).optional() });
export const LabReportBody = z.object({
  fileKey: z.string().optional(), fileBase64: z.string().max(14_000_000).optional(), contentType: z.enum(['application/pdf', 'image/jpeg', 'image/png']).default('application/pdf'),
  summary: z.object({ inRange: z.number().int().min(0), flagged: z.number().int().min(0), notes: z.string().max(1000).optional(), flaggedTests: z.array(z.string()).optional() }),
}).refine((r) => r.fileKey || r.fileBase64, { message: 'Attach the report file', path: ['fileKey'] });

// ---------- Admin ----------
export const AdminBookingsQuery = PageQuery.extend({ q: z.string().max(80).optional(), hospital: z.string().optional(), type: BookingTypeSchema.optional(), status: BookingStatusSchema.optional(), date: isoDate.optional() });
export const ForceTransitionBody = z.object({ to: BookingStatusSchema, reason: z.string().min(3).max(500), refundPaise: paise.optional() });
export const PartnersQuery = PageQuery.extend({ status: z.enum(['draft', 'in_review', 'live', 'paused', 'rejected', 'review', '']).optional(), review: boolish.optional(), q: z.string().max(80).optional() });
export const PartnerPatch = z.object({ action: z.enum(['go_live', 'pause', 'reject', 'resume', 'clear_review_flag']).optional(), commissionBps: z.number().int().min(0).max(5000).optional(), reason: z.string().max(500).optional() });
export const DocumentReviewBody = z.object({ status: z.enum(['verified', 'rejected']), note: z.string().max(300).optional() });
export const SupportThreadsQuery = PageQuery.extend({ status: z.enum(['bot', 'waiting_human', 'with_human', 'resolved']).optional() });
export const AssignThreadBody = z.object({ userId: z.string().optional() });
export const AdminRefundBody = z.object({ bookingId: z.string(), amountPaise: z.number().int().min(1), reason: z.string().min(3).max(300) });
export const SettlementsQuery = PageQuery.extend({ period: isoDate.optional().describe('periodFrom (Monday, IST)'), status: z.enum(['draft', 'approved', 'paid', 'on_hold']).optional(), hospitalId: z.string().optional() });
export const SettlementRunBody = z.object({ periodFrom: isoDate.optional(), periodTo: isoDate.optional(), hospitalId: z.string().optional() });
export const DietVideoBody = z.object({ title: z.string().min(2).max(160), dishName: z.string().min(1).max(120), region: z.string().max(60), dietTags: z.array(z.string().max(30)).max(20).default([]), youtubeId: z.string().regex(/^[A-Za-z0-9_-]{11}$/), durationSec: z.number().int().min(1).max(36000), steps: z.array(z.string().max(500)).max(50).default([]), published: z.boolean().default(false) });
export const AdminUserBody = z.object({ name: z.string().min(1).max(100), phone: phone.optional(), email: email.optional(), role: z.enum(['uh_ops', 'uh_support', 'uh_finance', 'uh_super']) }).refine((s) => s.phone || s.email, { message: 'Phone or email is required', path: ['phone'] });
export const AdminUserPatch = z.object({ status: z.enum(['active', 'disabled']).optional(), role: z.enum(['uh_ops', 'uh_support', 'uh_finance', 'uh_super']).optional() });
export const SettingsBody = z.record(z.string(), z.union([z.number(), z.string(), z.boolean()]));
export const AuditQuery = PageQuery.extend({ entity: z.string().optional(), actor: z.string().optional(), entityId: z.string().optional() });
export const UsersQuery = PageQuery.extend({ q: z.string().optional(), role: RoleSchema.optional() });

export type BookingBodyT = z.infer<typeof BookingBody>;
export type BookingDTOT = z.infer<typeof BookingDTO>;
