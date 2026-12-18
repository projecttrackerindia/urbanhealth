// Typed client for services/api, aligned to services/api/openapi.json and its route handlers.
// Every response is adapted from the wire format (wire.ts) to the UI's view types (types.ts) here,
// so screens never depend on wire details.
import { CANCELLED, type BookingStatus, type Role } from '@uh/shared';
import { http, type Query } from './http';
import type * as T from './types';
import type * as W from './wire';
import { istToUtc, istWeekday, shiftYmd, todayYmd, ymd } from '@/lib/format';

// Response type aliases (kept flat so tooling can read each call's path).
type RWWPageTSpecialty = W.WPage<T.Specialty>;
type RWWPageTDietVideo = W.WPage<T.DietVideo>;
type RWWPageWWProvider = W.WPage<W.WProvider>;
type RWWPageWWBooking = W.WPage<W.WBooking>;
type RWWPageWWLeaveItem = W.WPage<W.WLeaveItem>;
type RWWPageWWLabTest = W.WPage<W.WLabTest>;
type RWWPageWWStaff = W.WPage<W.WStaff>;
type RWWPageWWRecentPatient = W.WPage<W.WRecentPatient>;
type RWWPageidstringnamestringnullphonestringn = W.WPage<{ id: string; name: string | null; phone: string | null }>;

const enc = encodeURIComponent;
const ageFrom = (dob?: string | null) => {
  if (!dob) return undefined;
  const d = new Date(dob); const n = new Date();
  let a = n.getFullYear() - d.getFullYear();
  if (n.getMonth() < d.getMonth() || (n.getMonth() === d.getMonth() && n.getDate() < d.getDate())) a--;
  return a;
};
/** +91 E.164 from whatever the desk typed (10-digit Indian mobile, or full international). */
export const toE164 = (p: string) => { const d = p.replace(/\D/g, ''); return d.length === 10 ? `+91${d}` : `+${d}`; };

// ---------------------------------------------------------------- adapters
export function toBooking(w: W.WBooking): T.Booking {
  const paid = w.totalPaise === 0 || (w.payMode === 'online' ? !['pending_payment', 'payment_failed'].includes(w.status) : w.paidAtClinic);
  const addr = w.address ? [w.address.line1, w.address.area, w.address.city].filter(Boolean).join(', ') : null;
  return {
    id: w.id, code: w.code, type: w.type, mode: w.mode, status: w.status,
    patient: { id: w.patient?.id ?? w.patientId, name: w.patient?.name ?? '—', relation: w.patient?.relation, phone: w.customerPhone ?? null, gender: w.patientGender ?? undefined, age: ageFrom(w.patientDob) },
    customerId: w.customerId, hospitalId: w.hospitalId, hospitalName: w.hospital?.name ?? '', branchId: w.branchId,
    providerId: w.providerId, providerName: w.provider?.name ?? null, labTestIds: w.labTestIds, testNames: w.labTests?.map((t) => t.name),
    startsAt: w.startsAt, endsAt: w.endsAt, payMode: w.payMode, paid, paymentMethod: w.payMode === 'at_clinic' && w.paidAtClinic ? 'desk' : null,
    feePaise: w.feePaise, platformFeePaise: w.platformFeePaise, discountPaise: w.discountPaise, totalPaise: w.totalPaise,
    notes: w.notes, reason: w.notes, cancelReason: w.cancelReason, cancelledBy: w.cancelledBy, followUpOfId: w.followUpOfId, rescheduledFromId: w.rescheduledFromId,
    tokenNo: w.tokenNo, videoRoomId: w.videoRoomId, collectorUserId: w.collectorUserId, collectorName: w.collector?.name ?? null, address: addr,
    hasConsent: w.canSeeHistory, createdAt: w.createdAt, checkedInAt: null,
  };
}
/** Action responses (start, check-in, assign…) carry the booking without relations; keep what the list already knew. */
export function mergeBooking(old: T.Booking, fresh: T.Booking): T.Booking {
  const known = fresh.patient.name !== '—';
  return {
    ...old, ...fresh,
    patient: known ? { ...old.patient, ...Object.fromEntries(Object.entries(fresh.patient).filter(([, v]) => v != null)) } : old.patient,
    providerName: fresh.providerName ?? old.providerName, hospitalName: fresh.hospitalName || old.hospitalName,
    testNames: fresh.testNames ?? old.testNames, collectorName: fresh.collectorName ?? (fresh.collectorUserId === old.collectorUserId ? old.collectorName : null),
    address: fresh.address ?? old.address, hasConsent: fresh.hasConsent ?? old.hasConsent,
  };
}
const toProvider = (p: W.WProvider): T.Provider => ({ ...p, about: p.about ?? undefined });
const toLabTest = (t: W.WLabTest): T.LabTest & { active?: boolean } => ({ ...t, hospitalId: '' });
const toStaff = (u: W.WStaff): T.Staff => ({ ...u, name: u.name ?? '—', hospitalId: null });
const toSettlement = (s: W.WSettlement): T.Settlement => ({
  id: s.id, hospitalId: s.hospitalId, hospitalName: s.hospitalName ?? '', periodFrom: s.periodFrom, periodTo: s.periodTo, bookings: s.bookingCount ?? s.bookings ?? 0,
  grossPaise: s.grossPaise, commissionPaise: s.commissionPaise, gstPaise: s.gstPaise, tcsPaise: s.tcsPaise, tdsPaise: s.tdsPaise, refundsPaise: s.refundsPaise,
  netPaise: s.netPaise, status: s.status, utr: s.utr ?? null, paidAt: s.paidAt ?? null, holdReason: s.holdReason ?? null, transferId: s.transferId ?? null,
});
const toBlock = (r: W.WScheduleRow): T.ScheduleBlock => ({ id: r.id, weekday: r.weekday, start: r.start, end: r.end, mode: r.mode, slotMinutes: r.slotMinutes, perSlot: r.perSlot, branchId: r.branchId });
const toLeave = (providerId: string) => (l: W.WLeave): T.Leave => ({ id: l.id, providerId, from: l.from, to: l.to, reason: l.reason ?? '' });
const toUser = (u: W.WUser | W.WMe): T.User => ({
  id: u.id, phone: u.phone, email: u.email, name: u.name ?? '', role: u.role, hospitalId: u.hospitalId,
  hospitalName: 'hospital' in u ? u.hospital?.name ?? null : null, status: 'active', createdAt: '',
});
/** First Tuesday on or after `from` (payouts go out on Tuesdays, CONTRACT §6). */
const nextTuesday = (from: string) => { let d = from < todayYmd() ? todayYmd() : from; while (istWeekday(istToUtc(d, '12:00')) !== 2) d = shiftYmd(d, 1); return istToUtc(d, '11:00'); };

// ---------------------------------------------------------------- auth (§3)
export const auth = {
  sendOtp: async (target: string, channel: T.OtpChannel, email?: string): Promise<T.OtpSendResult> => {
    const r = await http.post<W.WOtpSend>('/auth/otp/send', { target: target.includes('@') ? target.trim() : toE164(target), channel, email });
    return { challengeId: r.challengeId, channel: r.channel, resendAfterSec: r.resendAfterSec, expiresInSec: Math.max(0, Math.round((new Date(r.expiresAt).getTime() - Date.now()) / 1000)), deliveredTo: r.deliveredTo };
  },
  verifyOtp: async (challengeId: string, code: string): Promise<T.OtpVerifyResult> => {
    const r = await http.post<W.WAuth>('/auth/otp/verify', { challengeId, code });
    return { access: r.access, user: toUser(r.user), isNew: r.isNew };
  },
  logout: () => http.post<{ ok: true }>('/auth/logout'),
  me: async () => toUser(await http.get<W.WMe>('/me')),
};

export const catalog = {
  specialties: async () => (await http.get<RWWPageTSpecialty>('/specialties')).items,
  dietVideos: async (q?: string): Promise<T.Page<T.DietVideo>> => http.get<RWWPageTDietVideo>('/diet/videos', { q, limit: 50 }),
  /** Only bookable slots (available === true) are returned. */
  slots: async (providerId: string, date: string, mode: 'clinic' | 'video'): Promise<T.Slot[]> => {
    const r = await http.get<{ date: string; slots: W.WSlot[] }>(`/providers/${enc(providerId)}/slots`, { date, mode });
    return r.slots.filter((s) => s.available).map((s) => ({ startsAt: s.startsAt, endsAt: s.endsAt, left: s.capacity - s.booked }));
  },
};

// ---------------------------------------------------------------- hospital
const onboardingView = (o: W.WOnboarding): T.OnboardingState => ({
  hospital: { id: o.hospital.id, name: o.hospital.name, slug: o.hospital.slug, type: o.hospital.type as T.HospitalType, status: o.hospital.status as T.HospitalStatus,
    city: o.hospital.city, area: o.hospital.area, gstin: o.hospital.gstin, pan: o.hospital.pan, commissionBps: o.hospital.commissionBps, createdAt: '',
    bankLinked: o.hospital.bankLinked, bankLast4: o.hospital.bankLast4 ?? null, bankName: o.hospital.bankName ?? null, rejectReason: o.hospital.rejectReason },
  steps: o.steps, completed: o.steps.filter((s) => s.done).map((s) => s.step),
  drafts: Object.fromEntries(Object.entries(o.drafts ?? {}).map(([k, v]) => [Number(k), v])),
  documents: o.documents.map((d) => ({ id: d.id, hospitalId: o.hospital.id, kind: d.kind as T.DocumentKind, fileKey: '', fileName: d.fileName ?? undefined, status: d.status as T.DocumentStatus, expiresAt: d.expiresAt, note: d.note, uploadedAt: '' })),
});

export const hospital = {
  onboarding: async () => onboardingView(await http.get<W.WOnboarding>('/hospital/onboarding')),
  /** Body per step: OnboardingStep1..6 in packages/shared/src/api.ts. */
  saveStep: async (step: number, body: Record<string, unknown>) => onboardingView(await http.put<W.WOnboarding>(`/hospital/onboarding/${step}`, body)),
  /** Save for later: stored as-is (unvalidated) by the API and returned in `drafts`. */
  saveDraft: async (step: number, body: Record<string, unknown>) => onboardingView(await http.put<W.WOnboarding>(`/hospital/onboarding/${step}`, body, { query: { draft: 1 } })),
  /** presign → PUT the file → register the document. */
  uploadDocument: async (kind: T.DocumentKind, file: File) => {
    const ct = (['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(file.type) ? file.type : 'application/pdf') as string;
    const p = await http.post<W.WPresign>('/uploads/presign', { purpose: 'partner_document', contentType: ct, fileName: file.name });
    if (!p.uploadUrl.startsWith('mock://')) {
      const r = await fetch(p.uploadUrl, { method: p.method, body: file, headers: p.headers });
      if (!r.ok) throw new Error('Upload failed. Try again.');
    }
    return http.post<{ id: string; kind: string; status: string }>('/hospital/documents', { kind, fileKey: p.key, fileName: file.name });
  },
  /** Composed from /hospital/dashboard, providers + schedules, desk queue, lab bookings and payouts. */
  dashboard: async (): Promise<T.HospitalDashboard> => {
    const today = todayYmd();
    const [d, provs, queue, labs, pay] = await Promise.all([
      http.get<W.WDashboard>('/hospital/dashboard'),
      http.get<RWWPageWWProvider>('/hospital/providers', { limit: 100 }),
      http.get<W.WQueue>('/desk/queue', { date: today }),
      http.get<RWWPageWWBooking>('/lab/bookings', { date: today, limit: 100 }).catch(() => ({ items: [] as W.WBooking[], nextCursor: null })),
      hospital.payouts().catch(() => null),
    ]);
    const active = provs.items.filter((p) => p.status !== 'inactive');
    const scheds = await Promise.all(active.map((p) => http.get<W.WSchedule>(`/hospital/providers/${enc(p.id)}/schedule`)));
    const specs = await catalog.specialties().catch(() => [] as T.Specialty[]);
    const wd = istWeekday(istToUtc(today, '12:00'));
    const now = Date.now();
    const mins = (t: string) => { const [h, m] = t.split(':').map(Number); return h! * 60 + m!; };
    const live = (s: BookingStatus) => !CANCELLED.includes(s) && s !== 'rescheduled';
    const by = d.today.byStatus;
    return {
      hospital: { name: d.hospital.name, status: d.hospital.status as T.HospitalStatus, reviewFlag: d.hospital.reviewFlag },
      bookingsToday: d.today.bookings,
      checkedIn: ['checked_in', 'with_doctor', 'completed', 'sample_collected', 'processing', 'report_ready'].reduce((a, k) => a + (by[k] ?? 0), 0),
      noShows: by.no_show ?? 0, revenueWeekPaise: d.weekGrossPaise,
      doctorsToday: active.map((p, i) => {
        const s = scheds[i]!;
        const blocks = s.week.filter((b) => b.weekday === wd);
        const onLeave = p.status === 'on_leave' || s.leaves.some((l) => new Date(l.from).getTime() <= now && new Date(l.to).getTime() >= now);
        const slots = blocks.reduce((a, b) => a + Math.floor((mins(b.end) - mins(b.start)) / b.slotMinutes) * b.perSlot, 0);
        return { providerId: p.id, name: p.name, specialty: specs.find((x) => x.id === p.specialtyIds[0])?.name ?? (p.kind === 'dietitian' ? 'Dietitian' : '—'),
          slots: onLeave ? 0 : slots, booked: queue.items.filter((b) => b.providerId === p.id && live(b.status)).length,
          status: onLeave ? 'on_leave' : !blocks.length ? 'off' : blocks.every((b) => b.mode === 'video') ? 'video_only' : 'on_duty' };
      }),
      lab: { homeVisits: labs.items.filter((b) => b.mode === 'home').length, collected: labs.items.filter((b) => ['sample_collected', 'processing', 'report_ready'].includes(b.status)).length,
        reportsDue: labs.items.filter((b) => ['sample_collected', 'processing'].includes(b.status)).length },
      nextPayout: pay?.next ?? (d.unsettledPaise ? { amountPaise: d.unsettledPaise, date: nextTuesday(today) } : null),
    };
  },
  /** API filters: q, kind, status. */
  providers: async (q: Query = {}): Promise<T.Page<T.Provider>> => {
    const r = await http.get<RWWPageWWProvider>('/hospital/providers', { ...q, kind: q.kind || undefined, status: q.status || undefined });
    return { items: r.items.map(toProvider), nextCursor: r.nextCursor };
  },
  provider: async (id: string) => toProvider(await http.get<W.WProvider>(`/hospital/providers/${enc(id)}`)),
  createProvider: async (b: T.ProviderInput) => toProvider(await http.post<W.WProvider>('/hospital/providers', b)),
  updateProvider: async (id: string, b: Partial<T.ProviderInput>) => { const { kind: _k, ...rest } = b; return toProvider(await http.patch<W.WProvider>(`/hospital/providers/${enc(id)}`, rest)); },
  deleteProvider: (id: string) => http.del<{ ok: true }>(`/hospital/providers/${enc(id)}`),
  /** GET returns the week and upcoming leave together. */
  schedule: async (id: string) => { const r = await http.get<W.WSchedule>(`/hospital/providers/${enc(id)}/schedule`); return { blocks: r.week.map(toBlock), leaves: r.leaves.map(toLeave(id)) }; },
  /** 409 `affected_bookings` (details.bookings: AffectedBooking[]); `apply` cancels + refunds them. */
  putSchedule: async (id: string, blocks: T.ScheduleBlock[], apply = false) => {
    const week = blocks.map((b) => ({ weekday: b.weekday, start: b.start, end: b.end, mode: b.mode, slotMinutes: b.slotMinutes, perSlot: b.perSlot, branchId: b.branchId ?? null }));
    const r = await http.put<{ week: W.WScheduleRow[]; cancelledBookingIds: string[] }>(`/hospital/providers/${enc(id)}/schedule`, { week }, { query: apply ? { apply: 1 } : undefined });
    return { blocks: r.week.map(toBlock), cancelled: r.cancelledBookingIds.length };
  },
  addLeave: async (id: string, b: { from: string; to: string; reason: string }, apply = false) => {
    const r = await http.post<W.WLeaveResult>(`/hospital/providers/${enc(id)}/leave`, b, { query: apply ? { apply: 1 } : undefined });
    return { leave: toLeave(id)(r), cancelled: r.cancelledBookingIds.length };
  },
  /** Current and upcoming leave; `started` leave cannot be removed (409 leave_started). */
  leaves: async (id: string): Promise<T.Leave[]> => (await http.get<RWWPageWWLeaveItem>(`/hospital/providers/${enc(id)}/leave`)).items.map((l) => ({ ...toLeave(id)(l), started: l.started })),
  deleteLeave: (id: string, leaveId: string) => http.del<{ ok: true }>(`/hospital/providers/${enc(id)}/leave/${enc(leaveId)}`),
  /** Deleted tests are soft-deactivated (active=false) by the API and hidden here. */
  labTests: async (q?: Query): Promise<T.Page<T.LabTest>> => {
    const r = await http.get<RWWPageWWLabTest>('/hospital/lab-tests', q);
    return { items: r.items.filter((t) => t.active !== false).map(toLabTest), nextCursor: r.nextCursor };
  },
  createLabTest: async (b: T.LabTestInput) => toLabTest(await http.post<W.WLabTest>('/hospital/lab-tests', b)),
  updateLabTest: async (id: string, b: Partial<T.LabTestInput>) => toLabTest(await http.patch<W.WLabTest>(`/hospital/lab-tests/${enc(id)}`, b)),
  deleteLabTest: (id: string) => http.del<{ ok: true }>(`/hospital/lab-tests/${enc(id)}`),
  /** API filters: role. `q` and `status` are filtered here. */
  staff: async (q: Query = {}): Promise<T.Page<T.Staff>> => {
    const { q: text, status, ...rest } = q;
    const r = await http.get<RWWPageWWStaff>('/hospital/staff', { ...rest, role: rest.role || undefined });
    const t = String(text ?? '').toLowerCase();
    const items = r.items.map(toStaff).filter((u) => (!status || u.status === status) && (!t || [u.name, u.email, u.phone].some((x) => x?.toLowerCase().includes(t))));
    return { items, nextCursor: r.nextCursor };
  },
  inviteStaff: async (b: { name: string; phone?: string; email?: string; role: Role; providerId?: string }) => toStaff(await http.post<W.WStaff>('/hospital/staff', b)),
  setStaffStatus: async (id: string, status: 'active' | 'disabled') => toStaff(await http.post<W.WStaff>(`/hospital/staff/${enc(id)}/${status === 'active' ? 'enable' : 'disable'}`)),
  bookings: async (q?: Query): Promise<T.Page<T.Booking>> => { const r = await http.get<RWWPageWWBooking>('/hospital/bookings', q); return { items: r.items.map(toBooking), nextCursor: r.nextCursor }; },
  payouts: async (): Promise<T.Payouts> => {
    const r = await http.get<W.WPayouts>('/hospital/payouts', { limit: 52 });
    const settlements = r.items.map(toSettlement);
    const pending = settlements.find((s) => s.status === 'approved' || s.status === 'draft');
    const next = pending ? { amountPaise: pending.netPaise, date: nextTuesday(shiftYmd(ymd(pending.periodTo), 1)) } : null;
    return { next, settlements, unsettledPaise: r.unsettledPaise };
  },
  statementCsv: (settlementId: string) => http.csv(`/hospital/settlements/${enc(settlementId)}/statement.csv`),
};

// ---------------------------------------------------------------- desk
const toLookup = (r: W.WDeskLookup): T.DeskLookup => ({
  exists: r.exists, consent: r.consent, maskedName: r.customer?.maskedName ?? null, customerName: r.customer?.name ?? null, hiddenFamilyMembers: r.hiddenFamilyMembers ?? 0,
  patients: r.items.map((p) => ({ id: p.id, name: p.name, relation: p.relation, gender: (p.gender ?? undefined) as T.PatientBrief['gender'], age: ageFrom(p.dob), visitsHere: p.visitsHere, lastVisitHere: p.lastVisitHere })),
});
export const desk = {
  /** Queue + the hospital's providers (for the doctor filter). Text search is applied here; the API has none. */
  queue: async (q: { date: string; providerId?: string; q?: string }): Promise<T.QueueResponse> => {
    const [r, provs, specs] = await Promise.all([
      http.get<W.WQueue>('/desk/queue', { date: q.date, providerId: q.providerId }),
      http.get<RWWPageWWProvider>('/hospital/providers', { limit: 100 }),
      catalog.specialties().catch(() => [] as T.Specialty[]),
    ]);
    const t = (q.q ?? '').toLowerCase().replace(/\s/g, '');
    const bookings = r.items.map(toBooking).filter((b) => !t || b.patient.name.toLowerCase().replace(/\s/g, '').includes(t) || b.code.toLowerCase().includes(t) || (b.patient.phone ?? '').includes(t));
    return { providers: provs.items.filter((p) => p.status !== 'inactive').map((p) => ({ id: p.id, name: p.name, kind: p.kind, specialty: specs.find((s) => s.id === p.specialtyIds[0])?.name ?? '' })), bookings };
  },
  /** Masked unless the customer consented; lists only family members who booked at this hospital. */
  findPatients: async (phone: string) => toLookup(await http.get<W.WDeskLookup>('/desk/patients', { phone: toE164(phone) })),
  requestConsent: (phone: string, channel: T.OtpChannel = 'whatsapp') => http.post<W.WOtpSend>('/desk/patients/consent', { phone: toE164(phone), channel }),
  verifyConsent: async (challengeId: string, code: string) => toLookup({ ...(await http.post<W.WDeskLookup>('/desk/patients/consent/verify', { challengeId, code })), hiddenFamilyMembers: 0 }),
  /** 403 `consent_required` when booking an unlisted family member of an existing customer without consent. */
  /** `extraToken: true` (no startsAt) adds the patient after today's booked slots when the doctor is full. */
  walkIn: async (b: { phone: string; name: string; patientId?: string; gender?: string; providerId: string; startsAt?: string; extraToken?: boolean; notes?: string }) => {
    const r = await http.post<{ booking: W.WBooking; customerCreated: boolean }>('/desk/bookings', { ...b, phone: toE164(b.phone), payMode: 'at_clinic' });
    return { booking: toBooking(r.booking), customerCreated: r.customerCreated };
  },
  calendar: async (q: { from: string; to: string; providerId?: string }) => {
    const r = await http.get<W.WDeskCalendar>('/desk/calendar', { from: q.from, to: q.to, providerId: q.providerId || undefined });
    return { bookings: r.items.map(toBooking), schedules: r.schedules.map((x) => ({ providerId: x.providerId, blocks: x.week.map(toBlock) })) };
  },
  recentPatients: async (q?: string): Promise<T.RecentPatient[]> =>
    (await http.get<RWWPageWWRecentPatient>('/desk/patients/recent', { q: q || undefined })).items.map((p) => ({
      id: p.id, name: p.name, relation: p.relation, gender: (p.gender ?? undefined) as T.PatientBrief['gender'], age: ageFrom(p.dob), phone: p.customerPhone,
      visits: p.visits, lastVisitAt: p.lastVisitAt, nextBookingAt: p.nextBookingAt })),
  billing: (date: string) => http.get<W.WDeskBilling>('/desk/billing', { date }),
  /** `method` records how a pay-at-clinic fee was paid (default cash). */
  checkIn: async (id: string, paidAtClinic?: boolean, method?: 'cash' | 'upi' | 'card') => toBooking((await http.post<{ booking: W.WBooking }>(`/desk/bookings/${enc(id)}/check-in`, { paidAtClinic: !!paidAtClinic, ...(paidAtClinic && method ? { method } : {}) })).booking),
  noShow: async (id: string, reason?: string) => toBooking((await http.post<{ booking: W.WBooking }>(`/desk/bookings/${enc(id)}/no-show`, reason ? { reason } : {})).booking),
  reschedule: async (id: string, startsAt: string) => toBooking((await http.post<{ booking: W.WBooking }>(`/desk/bookings/${enc(id)}/reschedule`, { startsAt })).booking),
  sendIn: async (id: string) => toBooking((await http.post<{ booking: W.WBooking }>(`/desk/bookings/${enc(id)}/send-in`)).booking),
};

// ---------------------------------------------------------------- doctor
const toHistory = (h: W.WHistory): T.PatientHistory => ({
  patient: { id: h.patient.id, name: h.patient.name, gender: (h.patient.gender ?? undefined) as T.PatientBrief['gender'], age: ageFrom(h.patient.dob) },
  items: [
    ...h.prescriptions.map((r) => ({ id: r.id, kind: 'prescription' as const, title: `Prescription · ${r.diagnosis}`, date: r.signedAt, summary: `${r.provider} · ${r.medicines.map((m) => m.name).join(', ')}` })),
    ...h.labReports.map((l) => ({ id: l.id, kind: 'lab_report' as const, title: `Lab report · ${l.bookingCode}`, date: l.releasedAt ?? '', flagged: l.summary?.flagged ?? 0,
      summary: `${l.summary?.inRange ?? 0} in range, ${l.summary?.flagged ?? 0} flagged${l.summary?.flaggedTests?.length ? ` (${l.summary.flaggedTests.join(', ')})` : ''}` })),
    ...h.dietPlans.map((d) => ({ id: d.id, kind: 'diet_plan' as const, title: 'Diet plan', date: d.createdAt, summary: d.goals })),
    ...h.visits.map((v) => ({ id: v.id, kind: 'visit' as const, title: `Visit · ${v.code}`, date: v.startsAt, summary: v.mode })),
  ].sort((a, b) => b.date.localeCompare(a.date)),
});
export const doctor = {
  queue: async (date: string) => (await http.get<W.WQueue>('/doctor/queue', { date })).items.map(toBooking),
  start: async (id: string) => toBooking((await http.post<{ booking: W.WBooking }>(`/doctor/bookings/${enc(id)}/start`)).booking),
  complete: async (id: string) => toBooking((await http.post<{ booking: W.WBooking }>(`/doctor/bookings/${enc(id)}/complete`)).booking),
  /** 403 `no_share_grant` when the patient has not shared records. */
  history: async (patientId: string) => toHistory(await http.get<W.WHistory>(`/doctor/patients/${enc(patientId)}/history`)),
  /** One per booking: a second POST is 409 `already_written`. */
  prescription: (id: string, b: T.PrescriptionInput) => http.post<{ id: string; bookingId: string; signedAt: string }>(`/doctor/bookings/${enc(id)}/prescription`, {
    diagnosis: b.diagnosis, medicines: b.medicines, advice: b.advice || undefined, tests: b.tests, ...(b.followUpInDays ? { followUpInDays: b.followUpInDays } : {}),
  }),
  dietPlan: (id: string, b: T.DietPlanInput) => http.post<{ id: string; bookingId: string }>(`/doctor/bookings/${enc(id)}/diet-plan`, {
    goals: b.goals, videoIds: b.videoIds,
    weekPlan: Object.fromEntries(b.weekPlan.map((d) => [d.day, d.meals.map((m) => ({ meal: m.slot, items: m.items.split(',').map((x) => x.trim()).filter(Boolean) }))])),
  }),
  /** Without apply: 409 `affected_bookings`. With apply: clinic-cancels and refunds them. */
  leave: async (b: { from: string; to: string; reason: string }, apply = false) => {
    const r = await http.post<W.WLeaveResult>('/doctor/leave', b, { query: apply ? { apply: 1 } : undefined });
    return { leave: { id: r.id, providerId: '', from: r.from, to: r.to, reason: r.reason ?? '' }, cancelled: r.cancelledBookingIds.length };
  },
  videoToken: (id: string) => http.get<{ roomId: string; token: string }>(`/bookings/${enc(id)}/video-token`),
};

// ---------------------------------------------------------------- lab
export const lab = {
  bookings: async (q: { date?: string; status?: string; q?: string }): Promise<T.Booking[]> => {
    const r = await http.get<RWWPageWWBooking>('/lab/bookings', { date: q.date, status: q.status, limit: 100 });
    const t = (q.q ?? '').toLowerCase();
    return r.items.map(toBooking).filter((b) => !t || b.code.toLowerCase().includes(t) || b.patient.name.toLowerCase().includes(t));
  },
  collectors: async () => (await http.get<RWWPageidstringnamestringnullphonestringn>('/lab/collectors')).items,
  assign: async (id: string, collectorUserId: string, etaMin?: number) => toBooking((await http.post<{ booking: W.WBooking }>(`/lab/bookings/${enc(id)}/assign`, { collectorUserId, etaMin })).booking),
  /** `report_ready` is refused here: upload the report instead. */
  status: async (id: string, to: BookingStatus, etaMin?: number) => toBooking((await http.post<{ booking: W.WBooking }>(`/lab/bookings/${enc(id)}/status`, { to, etaMin })).booking),
  /** multipart: `file` + `summary` JSON {inRange, flagged (count), flaggedTests, notes}. */
  uploadReport: async (id: string, file: File, summary: T.LabReportSummary, notes?: string) => {
    const fd = new FormData();
    fd.set('file', file);
    fd.set('summary', JSON.stringify({ inRange: summary.inRange, flagged: summary.flagged.length, flaggedTests: summary.flagged.map((f) => `${f.name} ${f.value} (normal ${f.range})`), ...(notes ? { notes } : {}) }));
    const r = await http.post<{ booking: W.WBooking; report: { id: string; status: string; summary: unknown } }>(`/lab/bookings/${enc(id)}/report`, fd);
    return { booking: toBooking(r.booking), reportId: r.report.id };
  },
  collectorToday: async () => (await http.get<RWWPageWWBooking>('/lab/collector/today')).items.map(toBooking),
};
