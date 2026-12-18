// Realistic, deterministic seed for the in-memory mock backend.
// 3 live partner hospitals (Kochi, Bengaluru) + 2 applicants, ~60 bookings over every status,
// support threads with bot transcripts, and settlement weeks built from partnerSplit.
import { CODE_PREFIX, DEFAULTS, flowFor, quote, refundFor, rupees, type BookingMode, type BookingStatus, type BookingType, type Role } from '@uh/shared';
import type {
  AuditEntry, Booking, BookingEvent, Branch, DietVideo, DocKind, Hospital, NotificationSent, PartnerDocument, Payment,
  PlatformSettings, Refund, Settlement, SupportMessage, SupportThreadRow, User,
} from '../types';
import { pathTo } from '@/lib/booking';
import { addDaysYmd, fmtDate, fmtTime, istDate, istStartOfDay, mondayOf } from '@/lib/time';
import { settlementLine } from '@/lib/settlement';
import { financialYear, invoiceNumber } from '@/lib/tax';

export const RULE_TEXT: Record<string, string> = {
  clinic_cancel_full: 'cancelled by clinic, 100% incl. platform fee',
  patient_4h_plus: 'patient cancelled 4h+ before, full fee',
  patient_1_to_4h: 'patient cancelled 1–4h before, 50% of fee',
  patient_under_1h: 'patient cancelled under 1h before, no refund',
};

export type Provider = { id: string; hospitalId: string; kind: 'doctor' | 'dietitian'; name: string; specialty: string; status: 'active' | 'on_leave' | 'inactive'; clinicFeePaise: number; videoFeePaise: number };
export type LabTest = { id: string; hospitalId: string; name: string; pricePaise: number };
export type Patient = { id: string; ownerUserId: string; name: string; relation: string; gender: string; dob: string | null };
export type Thread = SupportThreadRow & { botSummary: { summary: string; handoffReason: string | null; confidence: number | null } | null; resolvedNote?: string | null };
export type Otp = { id: string; target: string; channel: 'whatsapp' | 'email'; code: string; attempts: number; expiresAt: number; consumedAt: number | null; sentAt: number; lockedAt: number | null };

export type DB = {
  now: () => Date;
  users: User[];
  hospitals: Hospital[];
  branches: Branch[];
  documents: PartnerDocument[];
  providers: Provider[];
  labTests: LabTest[];
  patients: Patient[];
  bookings: (Booking & { labTestIds: string[]; taxable: boolean })[];
  events: BookingEvent[];
  payments: Payment[];
  refunds: Refund[];
  notifications: (NotificationSent & { bookingId: string | null })[];
  threads: Thread[];
  messages: SupportMessage[];
  settlements: Settlement[];
  dietVideos: DietVideo[];
  settings: PlatformSettings;
  audit: AuditEntry[];
  otps: Otp[];
  otpSends: { target: string; at: number }[];
  sessions: Map<string, { userId: string; refresh: string; revoked: boolean }>;
  reviewClearedAt: Record<string, string>;
  invoiceSeq: Record<string, number>;
  seq: number;
};

// mulberry32 — deterministic data every load
function rng(seed: number) {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createDb(nowFn: () => Date = () => new Date()): DB {
  const R = rng(20261218);
  const pick = <T,>(a: readonly T[]) => a[Math.floor(R() * a.length)];
  const between = (lo: number, hi: number) => Math.floor(lo + R() * (hi - lo + 1));
  let seq = 1000;
  const id = (p: string) => `${p}_${(seq++).toString(36)}${Math.floor(R() * 1e6).toString(36)}`;
  const NOW = nowFn();
  const t = (ms: number) => new Date(NOW.getTime() + ms).toISOString();
  const MIN = 60_000, HOUR = 3_600_000, DAY = 86_400_000;
  const today = istDate(NOW);

  // ---------- staff users
  const users: User[] = [
    { id: 'usr_super', name: 'Anita Menon', email: 'anita@urbanhealth.in', phone: '+919847000001', role: 'uh_super', hospitalId: null, status: 'active', createdAt: t(-200 * DAY), lastActiveAt: t(-5 * MIN) },
    { id: 'usr_ops', name: 'Rahul Nair', email: 'rahul@urbanhealth.in', phone: '+919847000002', role: 'uh_ops', hospitalId: null, status: 'active', createdAt: t(-150 * DAY), lastActiveAt: t(-12 * MIN) },
    { id: 'usr_support', name: 'Divya Pillai', email: 'divya@urbanhealth.in', phone: '+919847000003', role: 'uh_support', hospitalId: null, status: 'active', createdAt: t(-120 * DAY), lastActiveAt: t(-2 * MIN) },
    { id: 'usr_support2', name: 'Arjun Das', email: 'arjun@urbanhealth.in', phone: '+919847000006', role: 'uh_support', hospitalId: null, status: 'active', createdAt: t(-60 * DAY), lastActiveAt: t(-40 * MIN) },
    { id: 'usr_finance', name: 'Karthik Rao', email: 'karthik@urbanhealth.in', phone: '+919847000004', role: 'uh_finance', hospitalId: null, status: 'active', createdAt: t(-140 * DAY), lastActiveAt: t(-3 * HOUR) },
    { id: 'usr_ops_old', name: 'Sneha Thomas', email: 'sneha@urbanhealth.in', phone: '+919847000005', role: 'uh_ops', hospitalId: null, status: 'disabled', createdAt: t(-300 * DAY), lastActiveAt: t(-45 * DAY) },
  ];

  // ---------- hospitals
  const H = (o: Partial<Hospital> & Pick<Hospital, 'id' | 'name' | 'type' | 'status' | 'city' | 'area'>): Hospital => ({
    slug: o.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), gstin: '32ABCDE1234F1Z5', pan: 'ABCDE1234F', bankAccountRef: 'acc_' + o.id.slice(4),
    commissionBps: DEFAULTS.commissionBps, about: '', createdAt: t(-180 * DAY), ...o,
  });
  const hospitals: Hospital[] = [
    H({ id: 'hsp_periyar', name: 'Periyar Care Hospital', type: 'hospital', status: 'live', city: 'Kochi', area: 'Kadavanthra', gstin: '32AAKCP4821L1Z9', pan: 'AAKCP4821L', about: '120-bed multi-speciality hospital with an in-house lab and home collection across Ernakulam.' }),
    H({ id: 'hsp_malabar', name: 'Malabar Family Clinic', type: 'clinic', status: 'live', city: 'Kochi', area: 'Edappally', gstin: '32AAMFM7710Q1Z2', pan: 'AAMFM7710Q', commissionBps: 1200, about: 'Family medicine, paediatrics and dermatology clinic with video consults.' }),
    H({ id: 'hsp_indira', name: 'Indiranagar Health & Diagnostics', type: 'hospital', status: 'live', city: 'Bengaluru', area: 'Indiranagar', gstin: '29AAFCI3302K1ZQ', pan: 'AAFCI3302K', commissionBps: 900, about: 'Day-care hospital with NABL lab, two collectors and a nutrition desk.' }),
    H({ id: 'hsp_whitefield', name: 'Whitefield Diagnostics', type: 'lab', status: 'in_review', city: 'Bengaluru', area: 'Whitefield', gstin: '29AAHCW1180D1Z7', pan: 'AAHCW1180D', bankAccountRef: null, createdAt: t(-2 * DAY), about: 'Diagnostics lab applying for home collection in East Bengaluru.' }),
    H({ id: 'hsp_fortkochi', name: 'Fort Kochi Wellness Centre', type: 'diet_center', status: 'draft', city: 'Kochi', area: 'Fort Kochi', gstin: '', pan: 'AAJFF5521M', bankAccountRef: null, createdAt: t(-1 * DAY), about: 'Nutrition and lifestyle centre, onboarding started.' }),
  ];
  const branches: Branch[] = [
    { id: 'brn_p1', hospitalId: 'hsp_periyar', name: 'Main campus', area: 'Kadavanthra', city: 'Kochi', phone: '+91 484 220 1100' },
    { id: 'brn_m1', hospitalId: 'hsp_malabar', name: 'Edappally', area: 'Edappally', city: 'Kochi', phone: '+91 484 280 7711' },
    { id: 'brn_i1', hospitalId: 'hsp_indira', name: '100 Feet Road', area: 'Indiranagar', city: 'Bengaluru', phone: '+91 80 4110 2200' },
    { id: 'brn_w1', hospitalId: 'hsp_whitefield', name: 'ITPL Main Road', area: 'Whitefield', city: 'Bengaluru', phone: '+91 80 4920 1180' },
  ];
  const docKinds = (h: Hospital): DocKind[] => {
    const k: DocKind[] = ['clinical_establishment', 'gst', 'pan', 'cancelled_cheque', 'agreement'];
    if (h.type === 'lab' || h.id === 'hsp_periyar' || h.id === 'hsp_indira') k.splice(1, 0, 'lab_accreditation');
    return k;
  };
  const documents: PartnerDocument[] = [];
  for (const h of hospitals) {
    for (const kind of docKinds(h)) {
      let status: PartnerDocument['status'] = 'verified';
      let note: string | null = null;
      if (h.id === 'hsp_whitefield') {
        if (kind === 'lab_accreditation' || kind === 'agreement') status = 'uploaded';
        if (kind === 'cancelled_cheque') { status = 'rejected'; note = 'Account holder name does not match the GSTIN. Upload a cheque in the company name.'; }
      }
      if (h.id === 'hsp_fortkochi') {
        if (kind === 'gst' || kind === 'agreement' || kind === 'cancelled_cheque') continue; // not uploaded yet
        status = 'uploaded';
      }
      documents.push({
        id: id('doc'), hospitalId: h.id, kind, fileKey: `partners/${h.id}/${kind}.pdf`, status, note,
        expiresAt: kind === 'clinical_establishment' || kind === 'lab_accreditation' ? addDaysYmd(today, between(120, 700)) + 'T00:00:00.000Z' : null,
        uploadedAt: h.status === 'live' ? t(-170 * DAY) : t(-between(2, 30) * HOUR),
      });
    }
  }

  // ---------- providers & lab tests
  const providers: Provider[] = [
    { id: 'prv_1', hospitalId: 'hsp_periyar', kind: 'doctor', name: 'Dr. Meera Krishnan', specialty: 'General medicine', status: 'active', clinicFeePaise: 60000, videoFeePaise: 50000 },
    { id: 'prv_2', hospitalId: 'hsp_periyar', kind: 'doctor', name: 'Dr. Thomas Varghese', specialty: 'Cardiology', status: 'active', clinicFeePaise: 120000, videoFeePaise: 90000 },
    { id: 'prv_3', hospitalId: 'hsp_periyar', kind: 'doctor', name: 'Dr. Lakshmi Menon', specialty: 'Gynaecology', status: 'active', clinicFeePaise: 80000, videoFeePaise: 70000 },
    { id: 'prv_4', hospitalId: 'hsp_periyar', kind: 'dietitian', name: 'Nisha George', specialty: 'Clinical nutrition', status: 'active', clinicFeePaise: 70000, videoFeePaise: 60000 },
    { id: 'prv_5', hospitalId: 'hsp_malabar', kind: 'doctor', name: 'Dr. Faisal Rahman', specialty: 'Paediatrics', status: 'active', clinicFeePaise: 50000, videoFeePaise: 45000 },
    { id: 'prv_6', hospitalId: 'hsp_malabar', kind: 'doctor', name: 'Dr. Anjali Suresh', specialty: 'Dermatology', status: 'on_leave', clinicFeePaise: 70000, videoFeePaise: 60000 },
    { id: 'prv_7', hospitalId: 'hsp_malabar', kind: 'doctor', name: 'Dr. Joseph Mathew', specialty: 'Family medicine', status: 'active', clinicFeePaise: 40000, videoFeePaise: 40000 },
    { id: 'prv_8', hospitalId: 'hsp_indira', kind: 'doctor', name: 'Dr. Priya Raghavan', specialty: 'Endocrinology', status: 'active', clinicFeePaise: 110000, videoFeePaise: 90000 },
    { id: 'prv_9', hospitalId: 'hsp_indira', kind: 'doctor', name: 'Dr. Vikram Shetty', specialty: 'Orthopaedics', status: 'active', clinicFeePaise: 100000, videoFeePaise: 80000 },
    { id: 'prv_10', hospitalId: 'hsp_indira', kind: 'doctor', name: 'Dr. Kavya Hegde', specialty: 'ENT', status: 'active', clinicFeePaise: 70000, videoFeePaise: 60000 },
    { id: 'prv_11', hospitalId: 'hsp_indira', kind: 'dietitian', name: 'Ritu Agarwal', specialty: 'Diabetes nutrition', status: 'active', clinicFeePaise: 80000, videoFeePaise: 75000 },
  ];
  const labTests: LabTest[] = [
    { id: 'lab_1', hospitalId: 'hsp_periyar', name: 'Full body checkup', pricePaise: 249900 },
    { id: 'lab_2', hospitalId: 'hsp_periyar', name: 'HbA1c', pricePaise: 45000 },
    { id: 'lab_3', hospitalId: 'hsp_periyar', name: 'Lipid profile', pricePaise: 60000 },
    { id: 'lab_4', hospitalId: 'hsp_indira', name: 'Thyroid profile (T3, T4, TSH)', pricePaise: 55000 },
    { id: 'lab_5', hospitalId: 'hsp_indira', name: 'Complete blood count', pricePaise: 39900 },
    { id: 'lab_6', hospitalId: 'hsp_indira', name: 'Vitamin D3', pricePaise: 120000 },
  ];

  // ---------- customers and patients
  const custNames = [
    'Arun Kumar', 'Sreeja Priya', 'Mariam Fathima', 'Ravi Iyer', 'Rohit Menon', 'Kavitha Devi', 'Abdul Salam', 'Neha Sharma',
    'Ganesh Prabhu', 'Shalini Reddy', 'Jijo Joseph', 'Aparna Nambiar', 'Sanjay Gowda', 'Fathima Beevi', 'Deepak Kamath',
    'Ann Mary Thomas', 'Harish Bhat', 'Lekha Warrier', 'Imran Khan', 'Pooja Kulkarni',
  ];
  const customers: User[] = custNames.map((n, i) => ({
    id: `cus_${i + 1}`, name: n, email: i % 3 === 0 ? `${n.split(' ')[0].toLowerCase()}@example.com` : null,
    phone: `+9198${String(46000000 + i * 7919).padStart(8, '0')}`, role: 'customer' as Role, hospitalId: null, status: 'active' as const, createdAt: t(-between(5, 300) * DAY),
  }));
  users.push(...customers);
  users.push({ id: 'usr_hadmin', name: 'Biju Paul', email: 'admin@periyarcare.example', phone: '+919847000099', role: 'hospital_admin', hospitalId: 'hsp_periyar', status: 'active', createdAt: t(-170 * DAY) });
  const patients: Patient[] = [];
  customers.forEach((c, i) => {
    patients.push({ id: `pat_${i + 1}`, ownerUserId: c.id, name: c.name, relation: 'self', gender: i % 2 ? 'female' : 'male', dob: `19${between(60, 99)}-0${between(1, 9)}-1${between(0, 9)}` });
    if (i % 4 === 0) patients.push({ id: `pat_${i + 1}m`, ownerUserId: c.id, name: `${pick(['Saraswathi', 'Mary', 'Leela', 'Khadeeja'])} ${c.name.split(' ')[1]}`, relation: 'mother', gender: 'female', dob: `195${between(0, 9)}-05-12` });
  });

  // ---------- bookings
  const bookings: DB['bookings'] = [];
  const events: BookingEvent[] = [];
  const payments: Payment[] = [];
  const refunds: Refund[] = [];
  const notifications: DB['notifications'] = [];
  const codeSeq: Record<BookingType, number> = { doctor: 4440, lab: 180, diet: 60 };
  const methods = ['UPI', 'UPI', 'UPI', 'card', 'netbanking'];
  const sysActor = { actorUserId: null, actorName: 'System', actorRole: 'system' as Role };

  const roleActor = (role: Role, b: { hospitalId: string; providerId: string | null; customerId: string }) => {
    if (role === 'customer') return { actorUserId: b.customerId, actorName: users.find((u) => u.id === b.customerId)!.name, actorRole: role };
    if (role === 'doctor' || role === 'dietitian') return { actorUserId: b.providerId, actorName: providers.find((p) => p.id === b.providerId)?.name ?? 'Doctor', actorRole: role };
    if (role === 'system') return sysActor;
    const nm: Partial<Record<Role, string>> = { front_desk: 'Front desk', hospital_admin: 'Hospital admin', lab_staff: 'Lab staff', collector: 'Collector' };
    void nm;
    return { actorUserId: null, actorName: hospitals.find((h) => h.id === b.hospitalId)!.name, actorRole: role };
  };

  type Spec = { status: BookingStatus; type: BookingType; mode: BookingMode; hospitalId: string; startsAt: number; payMode?: 'online' | 'at_clinic'; cancelHoursBefore?: number; reason?: string };
  const make = (s: Spec) => {
    const hosp = hospitals.find((h) => h.id === s.hospitalId)!;
    const provs = providers.filter((p) => p.hospitalId === hosp.id && (s.type === 'diet' ? p.kind === 'dietitian' : p.kind === 'doctor'));
    const prov = s.type === 'lab' ? null : pick(provs);
    const tests = s.type === 'lab' ? labTests.filter((l) => l.hospitalId === hosp.id) : [];
    const chosenTests = tests.length ? [pick(tests)] : [];
    const fee = s.type === 'lab' ? chosenTests.reduce((a, l) => a + l.pricePaise, 0) : s.mode === 'video' ? prov!.videoFeePaise : prov!.clinicFeePaise;
    const payMode = s.payMode ?? 'online';
    const q = quote(fee, { payMode });
    const cust = pick(customers);
    const pats = patients.filter((p) => p.ownerUserId === cust.id);
    const pat = pick(pats);
    const startsAt = new Date(s.startsAt);
    const isCancel = s.status === 'cancelled_by_patient' || s.status === 'cancelled_by_clinic' || s.status === 'rescheduled';
    const cancelAt = Math.min(s.startsAt - (s.cancelHoursBefore ?? 5) * HOUR, NOW.getTime() - 10 * MIN);
    let createdMs = Math.min(s.startsAt - between(6, 72) * HOUR, NOW.getTime() - between(20, 240) * MIN);
    if (isCancel && createdMs > cancelAt - 30 * MIN) createdMs = cancelAt - between(2, 30) * HOUR;
    const createdAt = new Date(createdMs);
    const code = CODE_PREFIX[s.type] + String(++codeSeq[s.type]).padStart(s.type === 'diet' ? 4 : 3, '0');
    const bId = id('bkg');
    const b: DB['bookings'][number] = {
      id: bId, code, type: s.type, mode: s.mode, status: s.status, patientId: pat.id, patientName: pat.name, customerId: cust.id, customerPhone: cust.phone!,
      hospitalId: hosp.id, hospitalName: hosp.name, branchName: branches.find((x) => x.hospitalId === hosp.id)?.name ?? null,
      providerId: prov?.id ?? null, providerName: prov?.name ?? null, labTestIds: chosenTests.map((l) => l.id), labTestNames: chosenTests.map((l) => l.name),
      startsAt: startsAt.toISOString(), endsAt: new Date(s.startsAt + (s.type === 'lab' ? 30 : 15) * MIN).toISOString(),
      payMode, paymentStatus: null, paymentMethod: null, feePaise: q.feePaise, platformFeePaise: q.platformFeePaise, discountPaise: q.discountPaise, totalPaise: q.totalPaise,
      createdAt: createdAt.toISOString(), notes: null, cancelReason: null, cancelledBy: null, tokenNo: s.mode === 'clinic' ? between(1, 40) : null,
      followUpOfId: null, rescheduledFromId: null, commissionBps: hosp.commissionBps, taxable: false,
    };
    // walk the shared state machine to the target status
    const start: BookingStatus = payMode === 'at_clinic' ? 'confirmed' : 'pending_payment';
    const path = pathTo(s.type, s.mode, start, s.status) ?? [start];
    const flow = flowFor(s.type, s.mode);
    let at = createdAt.getTime();
    events.push({ id: id('evt'), bookingId: bId, from: null, to: start, ...roleActor('customer', b), reason: null, at: new Date(at).toISOString() });
    for (let i = 1; i < path.length; i++) {
      const from = path[i - 1], to = path[i];
      const edge = flow[from]!.find((e) => e.to === to)!;
      const role = (to === 'cancelled_by_patient' ? 'customer' : edge.by.find((r) => r !== 'customer') ?? edge.by[0]) as Role;
      if (to === 'confirmed' || to === 'payment_failed') at += between(1, 4) * MIN;
      else if (to === 'cancelled_by_patient' || to === 'cancelled_by_clinic' || to === 'rescheduled') at = Math.max(at + MIN, cancelAt);
      else at = Math.max(at + 2 * MIN, Math.min(s.startsAt + (i - path.indexOf('confirmed') - 1) * between(5, 25) * MIN, NOW.getTime() - (path.length - i) * 2 * MIN));
      const reason = to === 'cancelled_by_clinic' ? s.reason ?? 'Doctor called in for emergency surgery' : to === 'cancelled_by_patient' ? s.reason ?? 'Plans changed' : to === 'sample_rejected' ? 'Sample haemolysed' : null;
      events.push({ id: id('evt'), bookingId: bId, from, to, ...roleActor(role, b), reason, at: new Date(at).toISOString() });
      if (to === 'cancelled_by_clinic' || to === 'cancelled_by_patient') { b.cancelReason = reason; b.cancelledBy = role; }
      if (to === 'confirmed') notifications.push({ id: id('ntf'), userId: cust.id, bookingId: bId, kind: 'booking_confirmed', title: 'Booking confirmed', body: `${code} on ${fmtDate(startsAt)} at ${fmtTime(startsAt)} is confirmed.`, channel: 'whatsapp', sentAt: new Date(at).toISOString(), readAt: new Date(at + 5 * MIN).toISOString() });
      if (to === 'waiting_room') notifications.push({ id: id('ntf'), userId: cust.id, bookingId: bId, kind: 'video_room_open', title: 'Your video room is open', body: 'Join from the app. The doctor will be with you shortly.', channel: 'push', sentAt: new Date(at).toISOString(), readAt: null });
      if (to === 'collector_on_way') notifications.push({ id: id('ntf'), userId: cust.id, bookingId: bId, kind: 'collector_on_way', title: 'Collector on the way', body: 'Arriving in about 20 minutes.', channel: 'whatsapp', sentAt: new Date(at).toISOString(), readAt: null });
      if (to === 'report_ready') notifications.push({ id: id('ntf'), userId: cust.id, bookingId: bId, kind: 'report_ready', title: 'Your report is ready', body: 'Open Reports in the app to view it.', channel: 'whatsapp', sentAt: new Date(at).toISOString(), readAt: null });
      if (to === 'cancelled_by_clinic') notifications.push({ id: id('ntf'), userId: cust.id, bookingId: bId, kind: 'cancelled_by_clinic', title: 'Booking cancelled by clinic', body: `Sorry, ${hosp.name} had to cancel ${code}. You get a full refund and the next free slot.`, channel: 'whatsapp', sentAt: new Date(at).toISOString(), readAt: null });
    }
    if (!['confirmed', 'pending_payment', 'payment_failed'].includes(s.status) && s.startsAt < NOW.getTime()) {
      notifications.push({ id: id('ntf'), userId: cust.id, bookingId: bId, kind: 'reminder_1h', title: 'Reminder: 1 hour to go', body: `${code} starts at the scheduled time.`, channel: 'whatsapp', sentAt: new Date(s.startsAt - HOUR).toISOString(), readAt: null });
    }
    // payments
    if (payMode === 'online') {
      const failed = s.status === 'payment_failed';
      const pending = s.status === 'pending_payment';
      const method = pick(methods);
      const p: Payment = {
        id: id('pay'), bookingId: bId, gateway: 'razorpay', orderId: `order_${bId.slice(4, 14)}`, paymentId: pending ? null : `pay_${bId.slice(4, 16)}`,
        status: failed ? 'failed' : pending ? 'created' : 'captured', amountPaise: q.totalPaise, method: pending ? null : method,
        capturedAt: failed || pending ? null : new Date(createdAt.getTime() + 2 * MIN).toISOString(), createdAt: createdAt.toISOString(),
      };
      payments.push(p);
      b.paymentMethod = p.method;
      if (s.status === 'cancelled_by_clinic' || s.status === 'cancelled_by_patient') {
        const dec = refundFor(q, startsAt, new Date(events[events.length - 1].at), s.status === 'cancelled_by_clinic' ? 'clinic' : 'patient');
        if (dec.refundPaise > 0) {
          refunds.push({
            id: id('rfd'), paymentId: p.id, bookingId: bId, bookingCode: code, hospitalName: hosp.name, patientName: pat.name, amountPaise: dec.refundPaise,
            reason: `Policy: ${RULE_TEXT[dec.rule] ?? dec.rule}`, initiatedBy: { id: 'system', name: 'System', role: 'system' }, status: 'processed',
            gatewayRefundId: `rfnd_${bId.slice(4, 14)}`, utr: `UTR${between(100000000, 999999999)}`, createdAt: events[events.length - 1].at,
          });
          p.status = dec.refundPaise >= p.amountPaise ? 'refunded' : 'partially_refunded';
          notifications.push({ id: id('ntf'), userId: cust.id, bookingId: bId, kind: 'refund_sent', title: 'Refund sent', body: `${rupees(dec.refundPaise)} is on its way to your ${method}.`, channel: 'whatsapp', sentAt: events[events.length - 1].at, readAt: null });
        }
      }
      b.paymentStatus = p.status;
    }
    bookings.push(b);
    return b;
  };

  // Today + in-flight. Times are relative to now so the console looks live at any hour.
  const P = 'hsp_periyar', M = 'hsp_malabar', I = 'hsp_indira';
  const nowMs = NOW.getTime();
  const todaySpecs: Spec[] = [
    { status: 'completed', type: 'doctor', mode: 'clinic', hospitalId: P, startsAt: nowMs - 5 * HOUR },
    { status: 'completed', type: 'doctor', mode: 'video', hospitalId: M, startsAt: nowMs - 4 * HOUR },
    { status: 'completed', type: 'diet', mode: 'video', hospitalId: I, startsAt: nowMs - 3 * HOUR },
    { status: 'completed', type: 'doctor', mode: 'clinic', hospitalId: I, startsAt: nowMs - 150 * MIN, payMode: 'at_clinic' },
    { status: 'report_ready', type: 'lab', mode: 'lab_visit', hospitalId: I, startsAt: nowMs - 6 * HOUR },
    { status: 'no_show', type: 'doctor', mode: 'clinic', hospitalId: P, startsAt: nowMs - 3 * HOUR, payMode: 'at_clinic' },
    { status: 'no_show', type: 'doctor', mode: 'video', hospitalId: M, startsAt: nowMs - 2 * HOUR },
    { status: 'cancelled_by_patient', type: 'doctor', mode: 'clinic', hospitalId: I, startsAt: nowMs + 3 * HOUR, cancelHoursBefore: 2.5, reason: 'Feeling better, will book later' },
    { status: 'cancelled_by_patient', type: 'lab', mode: 'home', hospitalId: P, startsAt: nowMs + 8 * HOUR, cancelHoursBefore: 9, reason: 'Booked the wrong test' },
    { status: 'cancelled_by_clinic', type: 'doctor', mode: 'clinic', hospitalId: P, startsAt: nowMs + 2 * HOUR, cancelHoursBefore: 4, reason: 'Dr. Varghese called in for emergency angioplasty' },
    { status: 'payment_failed', type: 'doctor', mode: 'video', hospitalId: I, startsAt: nowMs + 4 * HOUR },
    { status: 'payment_failed', type: 'lab', mode: 'home', hospitalId: I, startsAt: nowMs + 20 * HOUR },
    { status: 'pending_payment', type: 'doctor', mode: 'clinic', hospitalId: M, startsAt: nowMs + 5 * HOUR },
    { status: 'checked_in', type: 'doctor', mode: 'clinic', hospitalId: P, startsAt: nowMs + 10 * MIN },
    { status: 'checked_in', type: 'lab', mode: 'lab_visit', hospitalId: I, startsAt: nowMs - 10 * MIN },
    { status: 'with_doctor', type: 'doctor', mode: 'clinic', hospitalId: P, startsAt: nowMs - 8 * MIN },
    { status: 'with_doctor', type: 'doctor', mode: 'clinic', hospitalId: I, startsAt: nowMs - 15 * MIN, payMode: 'at_clinic' },
    { status: 'waiting_room', type: 'doctor', mode: 'video', hospitalId: M, startsAt: nowMs - 9 * MIN },
    { status: 'waiting_room', type: 'diet', mode: 'video', hospitalId: P, startsAt: nowMs + 6 * MIN },
    { status: 'in_call', type: 'doctor', mode: 'video', hospitalId: I, startsAt: nowMs - 6 * MIN },
    { status: 'collector_assigned', type: 'lab', mode: 'home', hospitalId: P, startsAt: nowMs + 90 * MIN },
    { status: 'collector_on_way', type: 'lab', mode: 'home', hospitalId: I, startsAt: nowMs + 20 * MIN },
    { status: 'collector_arrived', type: 'lab', mode: 'home', hospitalId: P, startsAt: nowMs - 3 * MIN },
    { status: 'sample_collected', type: 'lab', mode: 'home', hospitalId: P, startsAt: nowMs - 2 * HOUR },
    { status: 'processing', type: 'lab', mode: 'home', hospitalId: I, startsAt: nowMs - 4 * HOUR },
    { status: 'sample_rejected', type: 'lab', mode: 'lab_visit', hospitalId: P, startsAt: nowMs - 5 * HOUR },
    { status: 'confirmed', type: 'doctor', mode: 'clinic', hospitalId: P, startsAt: nowMs + 1 * HOUR },
    { status: 'confirmed', type: 'doctor', mode: 'video', hospitalId: M, startsAt: nowMs + 2 * HOUR },
    { status: 'confirmed', type: 'diet', mode: 'video', hospitalId: I, startsAt: nowMs + 3 * HOUR },
    { status: 'confirmed', type: 'doctor', mode: 'clinic', hospitalId: M, startsAt: nowMs + 4 * HOUR, payMode: 'at_clinic' },
    { status: 'confirmed', type: 'lab', mode: 'lab_visit', hospitalId: P, startsAt: nowMs + 22 * HOUR },
    { status: 'rescheduled', type: 'doctor', mode: 'video', hospitalId: I, startsAt: nowMs + 6 * HOUR, cancelHoursBefore: 20 },
  ];
  // Earlier this week (inside the 7-day window): 2 more clinic cancellations at Periyar → review flag.
  const weekSpecs: Spec[] = [
    { status: 'cancelled_by_clinic', type: 'doctor', mode: 'video', hospitalId: P, startsAt: nowMs - 1 * DAY, cancelHoursBefore: 3, reason: 'Doctor on unplanned leave' },
    { status: 'cancelled_by_clinic', type: 'lab', mode: 'home', hospitalId: P, startsAt: nowMs - 3 * DAY, cancelHoursBefore: 6, reason: 'No collector available for the slot' },
    { status: 'completed', type: 'doctor', mode: 'clinic', hospitalId: M, startsAt: nowMs - 1 * DAY - 2 * HOUR },
    { status: 'completed', type: 'doctor', mode: 'video', hospitalId: I, startsAt: nowMs - 2 * DAY },
    { status: 'report_ready', type: 'lab', mode: 'home', hospitalId: P, startsAt: nowMs - 2 * DAY - 3 * HOUR },
    { status: 'no_show', type: 'doctor', mode: 'clinic', hospitalId: I, startsAt: nowMs - 3 * DAY + 2 * HOUR },
    { status: 'cancelled_by_patient', type: 'diet', mode: 'video', hospitalId: P, startsAt: nowMs - 2 * DAY, cancelHoursBefore: 0.5, reason: 'Forgot about the call' },
  ];
  const upcoming: Spec[] = [
    { status: 'confirmed', type: 'doctor', mode: 'clinic', hospitalId: I, startsAt: nowMs + 1 * DAY + 2 * HOUR },
    { status: 'confirmed', type: 'lab', mode: 'home', hospitalId: I, startsAt: nowMs + 1 * DAY + 4 * HOUR },
    { status: 'confirmed', type: 'doctor', mode: 'video', hospitalId: P, startsAt: nowMs + 2 * DAY },
    { status: 'confirmed', type: 'diet', mode: 'video', hospitalId: P, startsAt: nowMs + 2 * DAY + 3 * HOUR },
  ];
  // Previous Mon–Sun (settlement week) and the week before (already paid).
  const thisMonday = mondayOf(today);
  const prevFrom = addDaysYmd(thisMonday, -7), prevTo = addDaysYmd(thisMonday, -1);
  const olderFrom = addDaysYmd(thisMonday, -14), olderTo = addDaysYmd(thisMonday, -8);
  const at = (ymd: string, h: number) => istStartOfDay(ymd).getTime() + h * HOUR;
  const settledSpecs: Spec[] = [];
  const settleHosp = [P, M, I];
  for (let i = 0; i < 16; i++) {
    const hospitalId = settleHosp[i % 3];
    const type: BookingType = i % 5 === 3 && hospitalId !== M ? 'lab' : i % 7 === 6 && hospitalId !== M ? 'diet' : 'doctor';
    const mode: BookingMode = type === 'lab' ? (i % 2 ? 'home' : 'lab_visit') : type === 'diet' ? 'video' : i % 3 === 1 ? 'video' : 'clinic';
    settledSpecs.push({ status: type === 'lab' ? 'report_ready' : 'completed', type, mode, hospitalId, startsAt: at(addDaysYmd(prevFrom, i % 7), 9 + (i % 9)) });
  }
  settledSpecs.push({ status: 'cancelled_by_clinic', type: 'doctor', mode: 'clinic', hospitalId: I, startsAt: at(addDaysYmd(prevFrom, 2), 11), reason: 'Clinic closed for local holiday' });
  const olderSpecs: Spec[] = [];
  for (let i = 0; i < 6; i++) olderSpecs.push({ status: 'completed', type: 'doctor', mode: i % 2 ? 'video' : 'clinic', hospitalId: settleHosp[i % 3], startsAt: at(addDaysYmd(olderFrom, i), 10 + i) });

  [...olderSpecs, ...settledSpecs, ...weekSpecs, ...todaySpecs, ...upcoming].forEach(make);

  // A support goodwill refund on a completed booking at Malabar in the settlement week → charged back to the partner.
  const gw = bookings.find((b) => b.hospitalId === M && b.status === 'completed' && b.startsAt >= istStartOfDay(prevFrom).toISOString() && b.startsAt < istStartOfDay(thisMonday).toISOString() && b.payMode === 'online');
  if (gw) {
    const p = payments.find((x) => x.bookingId === gw.id)!;
    refunds.push({
      id: id('rfd'), paymentId: p.id, bookingId: gw.id, bookingCode: gw.code, hospitalName: gw.hospitalName, patientName: gw.patientName, amountPaise: 20000,
      reason: 'Goodwill: doctor started 40 minutes late', initiatedBy: { id: 'usr_support', name: 'Divya Pillai', role: 'uh_support' }, status: 'processed',
      gatewayRefundId: 'rfnd_gw01', utr: 'UTR402911385', createdAt: new Date(new Date(gw.startsAt).getTime() + 5 * HOUR).toISOString(),
    });
    p.status = 'partially_refunded'; gw.paymentStatus = 'partially_refunded';
  }
  // One refund still pending at the gateway
  const pr = refunds.find((r) => bookings.find((b) => b.id === r.bookingId)?.status === 'cancelled_by_patient');
  if (pr) { pr.status = 'pending'; pr.utr = null; }

  // ---------- support threads
  const threads: Thread[] = [];
  const messages: SupportMessage[] = [];
  const bk = (status: BookingStatus, hospitalId?: string) => bookings.find((b) => b.status === status && (!hospitalId || b.hospitalId === hospitalId))!;
  const T = (o: { userId: string; booking?: (typeof bookings)[number]; status: Thread['status']; subject: string; priority: Thread['priority']; assignedTo?: string | null; createdAgo: number; waitingAgo?: number; firstResponseAgo?: number; summary?: string; handoff?: string; confidence?: number; msgs: [SupportMessage['from'], string, number][] }) => {
    const tid = id('thr');
    const user = users.find((u) => u.id === o.userId)!;
    const assignee = o.assignedTo ? users.find((u) => u.id === o.assignedTo)! : null;
    for (const [from, body, ago] of o.msgs) messages.push({ id: id('msg'), threadId: tid, from, body, meta: null, at: t(-ago * MIN), authorName: from === 'agent' ? assignee?.name ?? 'Support' : from === 'bot' ? 'Claude support agent' : from === 'user' ? user.name : 'System' });
    const last = o.msgs[o.msgs.length - 1];
    const waitingSince = o.waitingAgo != null ? t(-o.waitingAgo * MIN) : null;
    threads.push({
      id: tid, userId: user.id, userName: user.name, userPhone: user.phone, bookingId: o.booking?.id ?? null, bookingCode: o.booking?.code ?? null,
      status: o.status, assignedTo: assignee?.id ?? null, assignedToName: assignee?.name ?? null, priority: o.priority, subject: o.subject,
      lastMessage: last[1], lastMessageAt: t(-last[2] * MIN), waitingSince, firstResponseAt: o.firstResponseAgo != null ? t(-o.firstResponseAgo * MIN) : null,
      createdAt: t(-o.createdAgo * MIN), slaDueAt: null,
      botSummary: o.summary ? { summary: o.summary, handoffReason: o.handoff ?? null, confidence: o.confidence ?? null } : null,
    });
  };
  const ccb = bk('cancelled_by_clinic', P);
  T({ userId: ccb.customerId, booking: ccb, status: 'waiting_human', priority: 'high', subject: 'Clinic cancelled, wants same-day slot', createdAgo: 26, waitingAgo: 22,
    summary: `${ccb.code} was cancelled by the clinic. Full refund of the fee and platform fee is processing. Customer wants a same-day appointment with another cardiologist, which I cannot book on their behalf.`,
    handoff: 'Customer asked to talk to a person.', confidence: 0.62,
    msgs: [['user', `My appointment ${ccb.code} got cancelled. I took leave from work for this!`, 26], ['bot', 'I am sorry about this. The hospital cancelled because the doctor was called in for an emergency. Your full payment, including the ₹19 platform fee, is being refunded to your original payment method.', 25], ['user', 'I need to see a cardiologist today. Can someone help?', 23], ['bot', 'I am passing this to our team now so a person can look for a same-day slot. You will hear from them here.', 22], ['system', 'Handed to a person · reason: customer asked for a person', 22]] });
  const ps = bk('payment_failed', I);
  T({ userId: ps.customerId, booking: ps, status: 'waiting_human', priority: 'urgent', subject: 'Money debited, booking shows payment failed', createdAgo: 48, waitingAgo: 41,
    summary: `Customer says ₹${ps.totalPaise / 100} was debited by UPI but ${ps.code} shows payment failed. Gateway shows the payment as failed; a bank-side debit usually auto-reverses in 5–7 days.`,
    handoff: 'Payment disputes are always handled by a person.', confidence: 0.4,
    msgs: [['user', 'Money got debited from my account but the app says payment failed', 48], ['bot', 'Thanks for telling me. I can see the payment attempt for this booking was marked failed by the payment gateway. If your bank debited the amount, it is usually returned automatically within 5–7 working days.', 47], ['user', 'I want the booking, not a refund. The slot is in 4 hours', 43], ['bot', 'Understood. A person from our team will check with the gateway and help you keep the slot.', 41], ['system', 'Handed to a person · reason: payment dispute', 41]] });
  const lr = bk('sample_rejected', P);
  T({ userId: lr.customerId, booking: lr, status: 'waiting_human', priority: 'normal', subject: 'Needs re-collection for rejected sample', createdAgo: 12, waitingAgo: 9,
    summary: `Sample for ${lr.code} was rejected by the lab (haemolysed). Customer is entitled to a free re-collection and wants a home visit tomorrow morning.`, handoff: 'Re-collection scheduling needs a person.', confidence: 0.71,
    msgs: [['user', 'Lab says my sample was rejected. Do I have to pay again?', 12], ['bot', 'No. When a sample needs to be collected again, the re-collection is free. I am asking our team to schedule it for you.', 11], ['user', 'Tomorrow 7am at home please', 10], ['system', 'Handed to a person · reason: re-collection booking', 9]] });
  const ns = bk('no_show', M);
  T({ userId: ns.customerId, booking: ns, status: 'waiting_human', priority: 'normal', subject: 'Marked no-show, says doctor never joined', createdAgo: 70, waitingAgo: 64,
    summary: `${ns.code} (video) was marked no-show. Customer says they waited in the room and the doctor did not join. Policy gives nothing for a patient no-show; if the doctor was late, it is a clinic cancellation with a full refund. Needs a person to check the call logs.`,
    handoff: 'Disputed no-show.', confidence: 0.35,
    msgs: [['user', 'I was waiting 20 minutes and the doctor never came. Now it says I missed it??', 70], ['bot', 'I am sorry. I cannot see the call logs, so I am passing this to our team to check what happened. If the doctor did not join, you will get a full refund.', 66], ['system', 'Handed to a person · reason: disputed no-show', 64]] });
  const wr = bk('with_doctor', P);
  T({ userId: wr.customerId, booking: wr, status: 'with_human', priority: 'normal', subject: 'Wants printed bill with GST details', assignedTo: 'usr_support', createdAgo: 55, waitingAgo: 50, firstResponseAgo: 44,
    summary: 'Customer needs a bill with GST details for employer reimbursement.', handoff: 'Invoice requests go to a person.', confidence: 0.8,
    msgs: [['user', 'Need a proper bill for my company reimbursement', 55], ['bot', 'You can download the receipt from the booking page. If you need a GST invoice, our team will send one.', 54], ['system', 'Handed to a person · reason: GST invoice', 50], ['agent', 'Hi, this is Divya. I have asked the hospital for the GST invoice, you will have it on email within the day.', 44], ['user', 'Thanks, please also add my company name', 15]] });
  const cp = bk('cancelled_by_patient', I);
  T({ userId: cp.customerId, booking: cp, status: 'with_human', priority: 'low', subject: 'Asks why only 50% refunded', assignedTo: 'usr_super', createdAgo: 200, waitingAgo: 190, firstResponseAgo: 180,
    summary: `${cp.code} was cancelled between 1 and 4 hours before the start, so the policy refund is 50% of the fee. Customer is asking for the rest.`, handoff: 'Customer disputes the refund policy.', confidence: 0.55,
    msgs: [['user', 'Why did I get only half my money back?', 200], ['bot', 'Cancellations between 1 and 4 hours before the appointment get a 50% refund of the fee. The platform fee is not refunded for patient cancellations.', 199], ['user', 'That is not fair, I cancelled because I was unwell', 192], ['system', 'Handed to a person · reason: policy dispute', 190], ['agent', 'Hi, I am looking into this for you.', 180]] });
  const cf = bk('confirmed', M);
  T({ userId: cf.customerId, booking: cf, status: 'bot', priority: 'low', subject: 'Clinic directions', createdAgo: 4,
    msgs: [['user', 'Where is the clinic exactly? Is there parking?', 4], ['bot', 'Malabar Family Clinic is on the Edappally main road. The booking page has a map link. I do not have parking details, would you like me to ask the clinic?', 3]] });
  const lc = bk('collector_on_way', I);
  T({ userId: lc.customerId, booking: lc, status: 'bot', priority: 'normal', subject: 'Collector ETA', createdAgo: 6,
    msgs: [['user', 'When will the collector come?', 6], ['bot', 'Your collector is on the way and should arrive in about 20 minutes. Please stay fasting until the sample is taken.', 5]] });
  const done = bk('completed', I);
  T({ userId: done.customerId, booking: done, status: 'resolved', priority: 'low', subject: 'Prescription not visible', createdAgo: 600, waitingAgo: 590, firstResponseAgo: 585,
    summary: 'Prescription was not yet signed by the doctor.', handoff: 'Needs hospital follow-up.', confidence: 0.7,
    msgs: [['user', 'I cannot see my prescription', 600], ['bot', 'The doctor may still be finishing it. I will check with the team.', 599], ['agent', 'The doctor has signed it now. You will find it under Reports.', 585], ['user', 'Got it, thanks', 580], ['system', 'Resolved by Arjun Das', 579]] });
  T({ userId: 'cus_9', status: 'resolved', priority: 'low', subject: 'Change phone number', createdAgo: 1400,
    msgs: [['user', 'How do I change my phone number?', 1400], ['bot', 'Go to Profile, then Account, then Change phone. You will get a code on the new number to confirm.', 1399], ['user', 'Done', 1395], ['system', 'Resolved by Claude support agent', 1394]] });

  // ---------- settlements (built by the server's own run logic after db exists)
  const db: DB = {
    now: nowFn, users, hospitals, branches, documents, providers, labTests, patients, bookings, events, payments, refunds, notifications, threads, messages,
    settlements: [], dietVideos: [], audit: [], otps: [], otpSends: [], sessions: new Map(), reviewClearedAt: {}, invoiceSeq: {}, seq,
    settings: {
      platform_fee_paise: DEFAULTS.platformFeePaise, commission_default_bps: DEFAULTS.commissionBps, tds_bps: DEFAULTS.tdsBps,
      full_refund_hours: DEFAULTS.fullRefundHours, half_refund_hours: DEFAULTS.halfRefundHours, free_reschedule_hours: DEFAULTS.freeRescheduleHours,
      support_refund_cap_paise: DEFAULTS.supportAgentRefundCapPaise, bot_refund_cap_paise: DEFAULTS.supportBotRefundCapPaise,
    },
  };
  db.settlements.push(...buildSettlements(db, olderFrom, olderTo).map((x) => assignInvoice(db, x)));
  for (const s of db.settlements) { s.status = 'paid'; s.approvedBy = 'Karthik Rao'; s.utr = `UTR${between(100000000, 999999999)}`; s.transferId = `trf_${s.id.slice(4)}`; s.paidAt = istStartOfDay(addDaysYmd(olderTo, 2)).toISOString(); }
  const prev = buildSettlements(db, prevFrom, prevTo);
  for (const s of prev) {
    if (s.hospitalId === P) { s.status = 'approved'; s.approvedBy = 'Karthik Rao'; }
    if (s.hospitalId === I) { s.status = 'on_hold'; s.holdReason = 'Bank account re-verification pending after IFSC change'; }
  }
  db.settlements.push(...prev.map((x) => assignInvoice(db, x)));

  // ---------- diet videos
  const dv = (title: string, dishName: string, region: string, tags: string[], youtubeId: string, durationSec: number, published = true): DietVideo => ({
    id: id('dvd'), title, dishName, region, dietTags: tags, youtubeId, durationSec, published, updatedAt: t(-between(1, 60) * DAY),
    steps: ['Prep the ingredients', 'Cook as shown in the video', 'Serve fresh'],
  });
  db.dietVideos = [
    dv('Ragi dosa for steady sugar', 'Ragi dosa', 'Karnataka', ['diabetes', 'veg', 'breakfast'], 'aqz-KE-bpKQ', 412),
    dv('Kerala avial, less coconut', 'Avial', 'Kerala', ['heart', 'veg', 'lunch'], 'M7lc1UVf-VE', 538),
    dv('Moong dal chilla', 'Moong chilla', 'North India', ['weight_loss', 'veg', 'high_protein'], 'ysz5S6PUM-U', 301),
    dv('Fish moilee with steamed rice', 'Fish moilee', 'Kerala', ['nonveg', 'heart', 'dinner'], 'aqz-KE-bpKQ', 655),
    dv('Millet upma in 10 minutes', 'Millet upma', 'Tamil Nadu', ['diabetes', 'veg', 'breakfast'], 'ScMzIvxBSi4', 360),
    dv('Egg bhurji wrap', 'Egg wrap', 'Maharashtra', ['egg', 'high_protein'], 'jNQXAC9IVRw', 245, false),
    dv('Sprouts sundal', 'Sundal', 'Tamil Nadu', ['veg', 'snack', 'weight_loss'], 'LXb3EKWsInQ', 198, false),
  ];

  // ---------- audit history
  const A = (actor: string, action: string, entity: string, entityId: string, ago: number, before: unknown, after: unknown, reason: string | null) => {
    const u = users.find((x) => x.id === actor)!;
    db.audit.push({ id: id('aud'), actorUserId: u.id, actorName: u.name, actorRole: u.role, action, entity, entityId, before, after, reason, ip: '10.20.1.' + between(2, 200), at: t(-ago * MIN) });
  };
  A('usr_super', 'partner.commission', 'hospital', 'hsp_malabar', 9000, { commissionBps: 1000 }, { commissionBps: 1200 }, 'Revised terms signed on renewal');
  A('usr_ops', 'partner.document_reject', 'partner_document', documents.find((d) => d.status === 'rejected')!.id, 300, { status: 'uploaded' }, { status: 'rejected' }, 'Name mismatch on cheque');
  A('usr_finance', 'settlement.approve', 'settlement', prev.find((s) => s.hospitalId === P)!.id, 900, { status: 'draft' }, { status: 'approved' }, null);
  A('usr_finance', 'settlement.hold', 'settlement', prev.find((s) => s.hospitalId === I)!.id, 880, { status: 'draft' }, { status: 'on_hold' }, 'Bank account re-verification pending after IFSC change');
  if (gw) A('usr_support', 'refund.create', 'booking', gw.id, 3000, null, { amountPaise: 20000 }, 'Goodwill: doctor started 40 minutes late');
  A('usr_super', 'settings.update', 'setting', 'platform_fee_paise', 20000, { platform_fee_paise: 1500 }, { platform_fee_paise: 1900 }, 'Launch pricing approved by founders');
  A('usr_super', 'user.update', 'user', 'usr_ops_old', 60000, { status: 'active' }, { status: 'disabled' }, 'Left the company');
  db.audit.sort((a, b) => b.at.localeCompare(a.at));
  db.seq = seq;
  return db;
}

/** Bookings that settle in [from, to] (IST dates): completed/report_ready with start in the period. */
export function settledBookings(db: DB, hospitalId: string, from: string, to: string) {
  const lo = istStartOfDay(from).toISOString(), hi = istStartOfDay(addDaysYmd(to, 1)).toISOString();
  return db.bookings.filter((b) => b.hospitalId === hospitalId && (b.status === 'completed' || b.status === 'report_ready') && b.startsAt >= lo && b.startsAt < hi && b.feePaise > 0);
}

export function buildSettlements(db: DB, from: string, to: string): Settlement[] {
  const out: Settlement[] = [];
  for (const h of db.hospitals.filter((x) => x.status === 'live' || x.status === 'paused')) {
    const items = settledBookings(db, h.id, from, to);
    if (!items.length) continue;
    const ids = new Set(items.map((b) => b.id));
    const refundsPaise = db.refunds.filter((r) => ids.has(r.bookingId) && r.status !== 'failed').reduce((a, r) => a + r.amountPaise, 0);
    // Per-booking commission is frozen on the booking (commissionBps at booking time).
    const byBps = new Map<number, { feePaise: number; taxable: boolean }[]>();
    for (const b of items) byBps.set(b.commissionBps, [...(byBps.get(b.commissionBps) ?? []), { feePaise: b.feePaise, taxable: b.taxable }]);
    const taxableIds = new Set(items.filter((b) => b.taxable).map((b) => b.id));
    const taxablePaise = items.filter((b) => b.taxable).reduce((a, b) => a + b.feePaise, 0);
    const taxableRefundsPaise = db.refunds.filter((r) => taxableIds.has(r.bookingId) && r.status !== 'failed').reduce((a, r) => a + r.amountPaise, 0);
    const parts = [...byBps.entries()].map(([bpsV, its], i) => settlementLine(its, bpsV, db.settings.tds_bps, i === 0 ? refundsPaise : 0));
    const line = parts.reduce((a, p) => ({
      bookings: a.bookings + p.bookings, grossPaise: a.grossPaise + p.grossPaise, commissionPaise: a.commissionPaise + p.commissionPaise, gstPaise: a.gstPaise + p.gstPaise,
      tcsPaise: a.tcsPaise + p.tcsPaise, tdsPaise: a.tdsPaise + p.tdsPaise, refundsPaise: a.refundsPaise + p.refundsPaise, netPaise: a.netPaise + p.netPaise,
    }));
    out.push({
      id: `stl_${h.id.slice(4)}_${from.replace(/-/g, '')}`, hospitalId: h.id, hospitalName: h.name, periodFrom: from, periodTo: to, ...line,
      status: 'draft', transferId: null, utr: null, paidAt: null, holdReason: null, approvedBy: null, createdAt: istStartOfDay(addDaysYmd(to, 1)).toISOString(),
      gstin: h.gstin, pan: h.pan, taxablePaise, taxableRefundsPaise, invoiceNo: '',
    });
  }
  return out;
}

/** Give a new settlement line the next commission invoice number of its financial year. */
export function assignInvoice(db: DB, s: Settlement): Settlement {
  if (s.invoiceNo) return s;
  const fy = financialYear(s.periodTo);
  db.invoiceSeq[fy] = (db.invoiceSeq[fy] ?? 0) + 1;
  s.invoiceNo = invoiceNumber(fy, db.invoiceSeq[fy]);
  return s;
}
