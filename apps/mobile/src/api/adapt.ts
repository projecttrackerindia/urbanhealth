// Wire (services/api) → view models used by the screens. Pure functions, unit-tested.
import type { BookingStatus } from '@uh/shared';
import { languageName } from '@/lib/languages';
import type * as V from './types';
import type * as W from './wire';

const gender = (g: string | null | undefined): V.Gender | null => (g === 'female' || g === 'male' || g === 'other' ? g : null);
const relation = (r: string): V.Relation => (['self', 'mother', 'father', 'spouse', 'child', 'other'].includes(r) ? (r as V.Relation) : 'other');

export const user = (u: W.WUser): V.User => ({
  id: u.id, phone: u.phone, email: u.email, name: u.name, role: 'customer', gender: u.gender, dob: u.dob, city: u.city, profileComplete: u.profileComplete,
});

export function otpSend(r: W.WOtpSend, now = Date.now()): V.OtpSendRes {
  return { challengeId: r.challengeId, channel: r.channel, maskedTarget: r.deliveredTo, resendAfterSec: r.resendAfterSec, expiresInSec: Math.max(0, Math.round((Date.parse(r.expiresAt) - now) / 1000)) };
}
export const auth = (r: W.WAuth): V.OtpVerifyRes => ({ access: r.access, refresh: r.refresh, user: user(r.user), isNew: r.isNew || !r.user.profileComplete });

export const consents = (c: W.WConsents): V.Consents => ({ shareReports: c.shareReports, whatsappUpdates: c.whatsapp });
export const consentsBody = (c: Partial<V.Consents>) => ({ shareReports: c.shareReports, whatsapp: c.whatsappUpdates });

export const patient = (p: W.WPatient): V.Patient => ({ id: p.id, name: p.name, relation: relation(p.relation), gender: gender(p.gender), dob: p.dob, bloodGroup: p.bloodGroup });
/** PatientBody / AddressBody take optional fields but not null. */
export function dropNulls<T extends object>(o: T): { [K in keyof T]: Exclude<T[K], null> } {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined)) as never;
}
export const address = (a: W.WAddress): V.Address => ({ ...a, line2: a.line2 ?? null, lat: a.lat ?? null, lng: a.lng ?? null });

const hospital = (h: W.WHospitalMini, distanceKm: number | null = null, type: V.HospitalSummary['type'] = 'hospital'): V.HospitalSummary => ({ ...h, distanceKm, type });

export function providerHit(h: W.WProviderHit, mode?: 'clinic' | 'video'): V.ProviderSummary {
  const slotMode: 'clinic' | 'video' = mode ?? (h.modes.includes('clinic') && h.clinicFeePaise !== null ? 'clinic' : 'video');
  return {
    id: h.id, kind: h.kind, name: h.name, qualification: h.qualification, experienceYears: h.experienceYears, gender: gender(h.gender) ?? 'other',
    languages: h.languages.map(languageName), specialties: h.specialties, photoUrl: h.photoUrl, clinicFeePaise: h.clinicFeePaise, videoFeePaise: h.videoFeePaise,
    ratingAvg: h.rating ?? 0, ratingCount: h.ratingCount, hospital: hospital(h.hospital, h.distanceKm), nextSlot: h.nextSlotAt ? { startsAt: h.nextSlotAt, mode: slotMode } : null,
  };
}

/** Packages are tests with several parts; the API has no explicit flag. */
export const labTest = (t: W.WLabTest | W.WLabHit): V.LabTest => ({
  id: t.id, hospitalId: t.hospital.id, labName: t.hospital.name, name: t.name, code: t.code, includes: t.includes, sampleType: t.sampleType,
  fastingHours: t.fastingHours, pricePaise: t.feePaise, homeCollection: t.homeCollection, tatHours: t.tatHours, isPackage: t.includes.length >= 3,
});

export function search(r: W.WSearch, mode?: 'clinic' | 'video'): V.SearchRes {
  return {
    total: r.total, nextCursor: r.nextCursor,
    items: r.items.map((h): V.SearchResult => (h.kind === 'lab_test' ? { kind: 'lab_test', test: labTest(h) } : { kind: 'provider', provider: providerHit(h, mode) })),
  };
}

export function provider(p: W.WProvider): V.Provider {
  const b = p.hospital.branches[0];
  return {
    id: p.id, kind: p.kind, name: p.name, qualification: p.qualification, experienceYears: p.experienceYears, gender: gender(p.gender) ?? 'other', languages: p.languages.map(languageName),
    specialties: p.specialties.map((s) => s.name), photoUrl: p.photoUrl, clinicFeePaise: p.clinicFeePaise, videoFeePaise: p.videoFeePaise,
    ratingAvg: p.rating ?? 0, ratingCount: p.ratingCount, hospital: hospital(p.hospital),
    nextSlot: p.nextSlotAt ? { startsAt: p.nextSlotAt, mode: p.modes.includes('clinic') && p.clinicFeePaise !== null ? 'clinic' : 'video' } : null,
    registrationNo: p.registrationNo, about: p.about ?? '', freeFollowUpDays: p.freeFollowUpDays, status: p.status,
    branch: b ? { id: b.id, name: b.name, line1: b.line1, area: b.area, city: b.city, pincode: b.pincode ?? '', lat: b.lat, lng: b.lng, phone: b.phone ?? '' } : null,
  };
}

export const slots = (r: W.WSlots): V.SlotsRes => ({ date: r.date, served: r.served ?? true, slots: r.slots.map((s) => ({ startsAt: s.startsAt, endsAt: s.endsAt, available: s.available })) });
export const quote = (q: W.WQuote): V.QuoteRes => ({ feePaise: q.feePaise, platformFeePaise: q.platformFeePaise, discountPaise: q.discountPaise, totalPaise: q.totalPaise, freeFollowUp: q.freeFollowUp, hospitalId: q.hospitalId });

/** BookingBody has no hospitalId; optional fields are omitted, never null. */
export const bookingBody = (b: V.CreateBookingReq): W.WBookingBody =>
  dropNulls({ type: b.type, mode: b.mode, patientId: b.patientId, providerId: b.providerId, labTestIds: b.labTestIds, startsAt: b.startsAt, addressId: b.addressId, payMode: b.payMode, notes: b.notes || undefined });

export function bookingSummary(b: W.WBooking): V.BookingSummary {
  const tests = b.labTests ?? [];
  const title = b.provider?.name ?? (tests.length ? tests.map((x) => x.name).join(', ') : b.labTestIds.length === 1 ? 'Lab test' : `Lab tests (${b.labTestIds.length})`);
  const role = b.provider ? (b.provider.kind === 'dietitian' ? 'Dietitian' : b.provider.qualification) : null;
  return {
    id: b.id, code: b.code, type: b.type, mode: b.mode, status: b.status, startsAt: b.startsAt, endsAt: b.endsAt, title,
    subtitle: [role, b.hospital?.name].filter(Boolean).join(' · '),
    patient: b.patient ? { id: b.patient.id, name: b.patient.name, relation: relation(b.patient.relation) } : { id: b.patientId, name: '', relation: 'self' },
    fastingHours: null, labTestCount: b.labTestIds.length,
    prescriptionId: b.prescriptionId ?? null, dietPlanId: b.dietPlanId ?? null, reportId: b.labReportId ?? null,
    hasPrescription: !!b.prescriptionId, hasReport: !!b.labReportId || b.status === 'report_ready',
  };
}

export function bookingDetail(b: W.WBookingDetail, extra: { fastingHours?: number | null; labTests?: V.LabTest[] } = {}): V.Booking {
  const s = bookingSummary(b);
  const pay = b.payments[b.payments.length - 1];
  const ref = b.refunds[b.refunds.length - 1];
  return {
    ...s,
    fastingHours: extra.fastingHours ?? null,
    hasPrescription: !!b.prescriptionId,
    hasReport: b.labReport?.status === 'ready',
    hospital: hospital(b.hospital ?? { id: b.hospitalId, name: '', area: '', city: '' }, null, b.type === 'lab' ? 'lab' : 'hospital'),
    branch: b.branch ? { id: b.branch.id, name: b.branch.name, line1: b.branch.line1, area: b.branch.area, city: b.branch.city, pincode: b.branch.pincode ?? '', lat: b.branch.lat, lng: b.branch.lng, phone: b.branch.phone ?? '' } : null,
    // The detail DTO has the provider's id/name/kind/qualification only; fees and slots come from GET /providers/:id.
    provider: b.provider ? {
      id: b.provider.id, kind: b.provider.kind === 'dietitian' ? 'dietitian' : 'doctor', name: b.provider.name, qualification: b.provider.qualification, experienceYears: 0,
      gender: 'other', languages: [], specialties: [], photoUrl: b.provider.photoUrl, clinicFeePaise: null, videoFeePaise: null, ratingAvg: 0, ratingCount: 0,
      hospital: hospital(b.hospital ?? { id: b.hospitalId, name: '', area: '', city: '' }), nextSlot: null,
    } : null,
    labTests: extra.labTests ?? (b.labTests ?? []).map((x) => ({ id: x.id, hospitalId: b.hospitalId, labName: b.hospital?.name ?? '', name: x.name, code: '', includes: [], sampleType: '', fastingHours: 0, pricePaise: x.priceP, homeCollection: b.mode === 'home', tatHours: 24 })),
    address: b.address ? { ...b.address, line2: null, lat: null, lng: null } : null,
    payMode: b.payMode, feePaise: b.feePaise, platformFeePaise: b.platformFeePaise, discountPaise: b.discountPaise, totalPaise: b.totalPaise,
    notes: b.notes, cancelReason: b.cancelReason, cancelledBy: b.cancelledBy, followUpOfId: b.followUpOfId,
    rescheduledFromId: b.rescheduledFromId, rescheduledToId: null, rescheduleCount: b.rescheduleCount,
    tokenNo: b.tokenNo, queuePosition: null, videoRoomId: b.videoRoomId,
    collector: b.collectorUserId ? { name: null, phone: null, etaMin: b.collectorEtaMin, idVerified: true } : null,
    events: b.timeline.map((e, i) => ({ id: `${b.id}-${i}`, from: (e.from as BookingStatus | null) ?? null, to: e.to, actorRole: e.actorRole, reason: e.reason, at: e.at })),
    payment: pay ? { id: pay.id, status: pay.status as V.Payment['status'], amountPaise: pay.amountPaise, method: pay.method, capturedAt: pay.capturedAt } : null,
    refund: ref ? { id: ref.id, amountPaise: ref.amountPaise, status: ref.status as V.Refund['status'], utr: ref.utr, createdAt: ref.createdAt } : null,
    prescriptionId: b.prescriptionId, reportId: b.labReport?.status === 'ready' ? b.labReport.id : null, dietPlanId: b.dietPlanId,
    reviewed: !!b.review, createdAt: b.createdAt,
  };
}

export const paymentOrder = (p: NonNullable<W.WBookingCreate['payment']>): V.PaymentOrder => ({ razorpayOrderId: p.razorpayOrderId, amountPaise: p.amountPaise, currency: 'INR', keyId: p.keyId, testMode: p.mode === 'test' });

export const refundPreview = (r: W.WCancelPreview): V.CancelPreviewRes => ({
  refund: { refundPaise: r.preview.refundPaise, percent: r.preview.percent, includesPlatformFee: r.preview.includesPlatformFee, rule: r.preview.rule, paidPaise: r.preview.paidPaise },
});

export const videoToken = (v: W.WVideoToken): V.VideoTokenRes => {
  let provider = 'test';
  try { if (v.url) provider = new URL(v.url).hostname.split('.').slice(-2, -1)[0] || 'test'; } catch { /* keep test */ }
  return { roomId: v.roomId, token: v.token, url: v.url, provider, expiresAt: v.expiresAt };
};

export function report(r: W.WReport): V.ReportItem {
  const sum = r.kind === 'lab_report' && r.summary && typeof r.summary.inRange === 'number'
    ? { inRange: r.summary.inRange, flagged: r.summary.flagged ?? 0, total: r.summary.inRange + (r.summary.flagged ?? 0) } : null;
  return { id: r.id, kind: r.kind === 'lab_report' ? 'lab' : r.kind, title: r.title, source: r.source, date: r.date, patientId: r.patientId, bookingCode: r.bookingCode, hasFile: r.hasFile, summary: sum };
}

export const prescription = (p: W.WPrescription): V.Prescription => ({
  id: p.id, bookingId: p.bookingId, bookingCode: p.bookingCode, hasPdf: p.hasPdf, diagnosis: p.diagnosis, advice: p.advice ?? '', tests: p.tests,
  followUpInDays: p.followUpInDays, signedAt: p.signedAt,
  medicines: p.medicines.map((m) => ({ name: m.name, dose: m.dose, frequency: m.frequency, days: m.days || null, notes: m.notes ?? null })),
  provider: p.provider, hospital: { id: p.hospital.id, name: p.hospital.name }, patient: { id: p.patient.id, name: p.patient.name },
});

const KINDS: V.NotificationKind[] = ['booking_confirmed', 'reminder', 'video_room_open', 'collector_on_way', 'collector_arrived', 'report_ready', 'prescription_ready', 'refund_sent', 'booking_cancelled_by_clinic', 'follow_up_due'];
export const notification = (n: W.WNotification): V.AppNotification => ({
  id: n.id, kind: KINDS.includes(n.kind as V.NotificationKind) ? (n.kind as V.NotificationKind) : 'general', title: n.title, body: n.body,
  data: (n.data ?? {}) as V.AppNotification['data'], readAt: n.readAt, sentAt: n.createdAt,
});

export const dietVideo = (v: W.WDietVideo): V.DietVideo => ({ id: v.id, title: v.title, dishName: v.dishName, region: v.region, dietTags: v.dietTags, youtubeId: v.youtubeId, durationSec: v.durationSec, steps: v.steps });
export const dietPref = (p: W.WDietPref): V.DietPreference => ({ ...p, goal: p.goal as V.DietGoal });

const DAYS: V.DietDay['day'][] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const SLOTS: V.DietMeal['slot'][] = ['breakfast', 'lunch', 'snack', 'dinner'];
const slotOf = (meal: string, i: number): V.DietMeal['slot'] => {
  const m = meal.toLowerCase();
  return m.includes('break') ? 'breakfast' : m.includes('lunch') ? 'lunch' : m.includes('snack') || m.includes('tea') ? 'snack' : m.includes('dinner') || m.includes('supper') ? 'dinner' : SLOTS[i % 4];
};

/**
 * Builds the week the Diet tab shows. If a dietitian has written a plan (GET /diet/plan) we use it; otherwise the
 * "diet agent" sample week is assembled on the device from published videos that match the user's preferences.
 */
export function dietWeek(args: { preference: V.DietPreference | null; plan: W.WDietPlan | null; videos: W.WDietVideo[]; dietitian: V.ProviderSummary | null; city?: string | null }): V.DietPlanRes {
  const pref: V.DietPreference = args.preference ?? { goal: 'stay_healthy', type: 'veg', region: args.city ?? 'Kochi', allergies: [], mealsPerDay: 4 };
  const pool = (args.plan?.videos.length ? args.plan.videos : args.videos).map(dietVideo);
  const byId = new Map(pool.map((v) => [v.id, v]));
  const mealPrep = pool.find((v) => v.steps.length >= 4) ?? pool[0] ?? null;
  const cooking = pool.filter((v) => v !== mealPrep);
  let week: V.DietDay[];
  if (args.plan) {
    const entries = Object.entries(args.plan.weekPlan);
    week = DAYS.map((day, di) => {
      const found = entries.find(([k]) => k.toLowerCase().startsWith(day)) ?? entries[di % Math.max(entries.length, 1)];
      const meals = (found?.[1] ?? []).map((m, i) => {
        const v = m.videoId ? byId.get(m.videoId) : cooking[(di + i) % Math.max(cooking.length, 1)];
        return { slot: slotOf(m.meal, i), dish: m.items?.length ? m.items.join(', ') : m.meal, videoId: v?.id ?? null, videoMinutes: v ? Math.max(1, Math.round(v.durationSec / 60)) : null };
      });
      return { day, meals };
    });
  } else {
    const n = Math.max(3, Math.min(4, pref.mealsPerDay));
    week = DAYS.map((day, di) => ({
      day,
      meals: SLOTS.slice(0, n).map((slot, si) => {
        const v = cooking.length ? cooking[(di * 3 + si * 2) % cooking.length] : null;
        return { slot, dish: v?.title ?? '—', videoId: v?.id ?? null, videoMinutes: v ? Math.max(1, Math.round(v.durationSec / 60)) : null };
      }),
    }));
  }
  const d = args.plan?.provider ? { id: args.plan.provider.id, name: args.plan.provider.name, videoFeePaise: args.dietitian?.id === args.plan.provider.id ? args.dietitian.videoFeePaise : null, photoUrl: args.plan.provider.photoUrl }
    : args.dietitian ? { id: args.dietitian.id, name: args.dietitian.name, videoFeePaise: args.dietitian.videoFeePaise, photoUrl: args.dietitian.photoUrl ?? null } : null;
  return { preference: pref, isSample: !args.plan, week, mealPrep, dietitian: d };
}

export const thread = (t: W.WThread): V.SupportThread => ({
  id: t.id, status: t.status, bookingId: t.bookingId, createdAt: t.createdAt,
  messages: (t.messages ?? []).filter((m) => m.from !== 'system').map((m) => ({ id: m.id, from: m.from, body: m.body, at: m.at })),
});

export const hospitalAccess = (a: W.WHospitalAccess): V.HospitalAccess => ({ id: a.id, hospital: a.hospital, grantedAt: a.grantedAt, expiresAt: a.expiresAt });
