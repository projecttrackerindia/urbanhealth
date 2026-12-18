// In-memory fake database with realistic seed data (contract §11 seed list).
import { CODE_PREFIX, quote, type BookingMode, type BookingStatus, type BookingType, type Role } from '@uh/shared';
import type * as T from '@/api/types';
import { istToUtc, shiftYmd, todayYmd } from '@/lib/format';

export type DbPatient = T.PatientBrief & { ownerUserId: string };
export type DbOtp = { id: string; target: string; channel: T.OtpChannel; userId: string; attempts: number; expiresAt: number; createdAt: number; consumedAt?: number; purpose?: string; hospitalId?: string };
export type ShareGrant = { patientId: string; providerId: string; expiresAt?: string | null };

export type DB = {
  users: T.User[]; hospitals: T.Hospital[]; branches: T.Branch[]; documents: T.PartnerDocument[]; specialties: T.Specialty[];
  providers: T.Provider[]; schedules: (T.ScheduleBlock & { id: string; providerId: string })[]; leaves: T.Leave[]; labTests: T.LabTest[];
  patients: DbPatient[]; bookings: T.Booking[]; events: T.BookingEvent[]; payments: T.Payment[]; refunds: T.Refund[];
  settlements: T.Settlement[]; settlementLines: Record<string, T.SettlementLine[]>; prescriptions: T.Prescription[]; dietPlans: T.DietPlan[];
  reports: T.LabReport[]; grants: ShareGrant[]; access: { hospitalId: string; customerUserId: string; expiresAt: string }[]; otps: DbOtp[]; sessions: { id: string; userId: string; revoked?: boolean }[];
  onboarding: Record<string, { completed: number[]; draft: Record<string, unknown> }>; seq: Record<string, number>; n: number;
};

function rng(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export const nextId = (db: DB, p: string) => `${p}_${(++db.n).toString(36).padStart(4, '0')}`;

export function seed(now = new Date()): DB {
  const rand = rng(42);
  const pick = <X,>(a: readonly X[]): X => a[Math.floor(rand() * a.length)]!;
  const today = todayYmd();
  const created = new Date(now.getTime() - 40 * 86400000).toISOString();
  const db: DB = {
    users: [], hospitals: [], branches: [], documents: [], specialties: [], providers: [], schedules: [], leaves: [], labTests: [],
    patients: [], bookings: [], events: [], payments: [], refunds: [], settlements: [], settlementLines: {}, prescriptions: [], dietPlans: [],
    reports: [], grants: [], access: [], otps: [], sessions: [], onboarding: {}, seq: { doctor: 4440, lab: 200, diet: 80 }, n: 0,
  };
  const id = (p: string) => nextId(db, p);

  const spec = ['General physician', 'Diabetologist', 'Cardiologist', 'Dermatologist', 'Paediatrician', 'Gynaecologist', 'Orthopaedic', 'ENT'];
  spec.forEach((s, i) => db.specialties.push({ id: `sp_${i + 1}`, name: s, slug: s.toLowerCase().replace(/\s+/g, '-') }));
  db.specialties.push({ id: 'sp_diet', name: 'Dietitian', slug: 'dietitian' });

  const H = (h: Partial<T.Hospital> & Pick<T.Hospital, 'id' | 'name' | 'type' | 'status' | 'city' | 'area'>): T.Hospital => ({
    slug: h.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), commissionBps: 1000, gstin: null, pan: null, bankAccountRef: null, review: false,
    createdAt: created, about: '', photos: [], branchCount: 1, ...h,
  });
  db.hospitals.push(
    H({ id: 'h_lakeshore', name: 'Lakeshore Care Hospital', type: 'hospital', status: 'live', city: 'Kochi', area: 'Kadavanthra', gstin: '32AABCL1234F1Z5', pan: 'AABCL1234F', bankAccountRef: 'acc_LkCare01', branchCount: 2 }),
    H({ id: 'h_indira', name: 'Indiranagar Family Clinic', type: 'clinic', status: 'live', city: 'Bengaluru', area: 'Indiranagar', gstin: '29AACFI5678K1Z2', pan: 'AACFI5678K', bankAccountRef: 'acc_IndFam02', commissionBps: 1200 }),
    H({ id: 'h_kora', name: 'Koramangala Diagnostics', type: 'lab', status: 'in_review', city: 'Bengaluru', area: 'Koramangala', gstin: '29AAGCK9012M1Z8', pan: 'AAGCK9012M' }),
    H({ id: 'h_fort', name: 'Fort Kochi Wellness Clinic', type: 'clinic', status: 'draft', city: 'Kochi', area: 'Fort Kochi' }),
  );
  db.branches.push(
    { id: 'br_lk1', hospitalId: 'h_lakeshore', name: 'Kadavanthra (main)', line1: '12 KP Vallon Road', area: 'Kadavanthra', city: 'Kochi', pincode: '682020', phone: '+914844001100' },
    { id: 'br_lk2', hospitalId: 'h_lakeshore', name: 'Edappally', line1: '4 NH Bypass', area: 'Edappally', city: 'Kochi', pincode: '682024', phone: '+914844001200' },
    { id: 'br_in1', hospitalId: 'h_indira', name: 'Indiranagar', line1: '80 Feet Road', area: 'Indiranagar', city: 'Bengaluru', pincode: '560038', phone: '+918041002200' },
  );
  const doc = (hospitalId: string, kind: T.DocumentKind, status: T.DocumentStatus, fileName: string, expires?: number, note?: string): T.PartnerDocument => ({
    id: id('doc'), hospitalId, kind, fileKey: `partners/${hospitalId}/${kind}.pdf`, fileName, status, uploadedAt: created,
    expiresAt: expires ? new Date(now.getTime() + expires * 86400000).toISOString() : null, note: note ?? null,
  });
  for (const h of ['h_lakeshore', 'h_indira']) db.documents.push(doc(h, 'clinical_establishment', 'verified', 'registration.pdf', 700), doc(h, 'gst', 'verified', 'gst-certificate.pdf'),
    doc(h, 'pan', 'verified', 'pan.pdf'), doc(h, 'cancelled_cheque', 'verified', 'cheque.jpg'), doc(h, 'agreement', 'verified', 'agreement-signed.pdf'));
  db.documents.push(doc('h_lakeshore', 'lab_accreditation', 'verified', 'nabl.pdf', 400));
  db.documents.push(doc('h_kora', 'clinical_establishment', 'verified', 'registration.pdf', 500), doc('h_kora', 'lab_accreditation', 'uploaded', 'nabl.pdf', 300),
    doc('h_kora', 'gst', 'verified', 'gst.pdf'), doc('h_kora', 'cancelled_cheque', 'rejected', 'cheque-blurry.jpg', undefined, 'Photo is blurred; IFSC not readable'));
  db.documents.push(doc('h_fort', 'clinical_establishment', 'verified', 'registration.pdf', 600), doc('h_fort', 'lab_accreditation', 'uploaded', 'accreditation.pdf', 300));
  db.onboarding.h_fort = { completed: [1], draft: { '1': { name: 'Fort Kochi Wellness Clinic', type: 'clinic', city: 'Kochi', area: 'Fort Kochi', phone: '+914842200300', about: 'Family clinic near the beach road.' } } };
  for (const h of ['h_lakeshore', 'h_indira', 'h_kora']) db.onboarding[h] = { completed: [1, 2, 3, 4, 5, 6], draft: {} };

  const U = (u: Partial<T.User> & Pick<T.User, 'id' | 'name' | 'role'>): T.User => {
    const user: T.User = { status: 'active', createdAt: created, hospitalId: null, phone: null, email: null, ...u };
    if (user.hospitalId) user.hospitalName = db.hospitals.find((h) => h.id === user.hospitalId)?.name ?? null;
    db.users.push(user); return user;
  };
  U({ id: 'u_ops', name: 'Rahul Menon', role: 'uh_ops', email: 'ops@urbanhealth.in', phone: '+919800000002' });
  U({ id: 'u_hadmin', name: 'Thomas Mathew', role: 'hospital_admin', hospitalId: 'h_lakeshore', email: 'admin@lakeshore.in', phone: '+919811000001' });
  U({ id: 'u_desk', name: 'Anjali Nair', role: 'front_desk', hospitalId: 'h_lakeshore', email: 'desk@lakeshore.in', phone: '+919811000002' });
  U({ id: 'u_lab', name: 'Joseph Kurian', role: 'lab_staff', hospitalId: 'h_lakeshore', email: 'lab@lakeshore.in', phone: '+919811000003' });
  U({ id: 'u_coll1', name: 'Biju Thomas', role: 'collector', hospitalId: 'h_lakeshore', email: 'collector@lakeshore.in', phone: '+919811000004' });
  U({ id: 'u_coll2', name: 'Shibu Joseph', role: 'collector', hospitalId: 'h_lakeshore', email: 'collector2@lakeshore.in', phone: '+919811000005' });
  U({ id: 'u_hadmin2', name: 'Priya Shetty', role: 'hospital_admin', hospitalId: 'h_indira', email: 'admin@indirafamily.in', phone: '+919822000001' });
  U({ id: 'u_desk2', name: 'Manoj Gowda', role: 'front_desk', hospitalId: 'h_indira', email: 'desk@indirafamily.in', phone: '+919822000002' });
  U({ id: 'u_hadmin4', name: 'Leena George', role: 'hospital_admin', hospitalId: 'h_fort', email: 'admin@fortwellness.in', phone: '+919844000001' });
  U({ id: 'u_disabled', name: 'Old Desk Login', role: 'front_desk', hospitalId: 'h_lakeshore', email: 'olddesk@lakeshore.in', status: 'disabled' });

  type PSeed = [string, string, string, number, 'male' | 'female', string[], string, number, number, string];
  const ps: PSeed[] = [
    ['h_lakeshore', 'Dr. Anil Joseph', 'MBBS, MD (Medicine)', 14, 'male', ['English', 'Malayalam', 'Hindi'], 'sp_1', 60000, 50000, 'TCMC 41022'],
    ['h_lakeshore', 'Dr. Meera Krishnan', 'MBBS, DM (Endocrinology)', 11, 'female', ['English', 'Malayalam', 'Tamil'], 'sp_2', 80000, 70000, 'TCMC 52310'],
    ['h_lakeshore', 'Dr. Sanjay Pillai', 'MBBS, DM (Cardiology)', 18, 'male', ['English', 'Malayalam'], 'sp_3', 120000, 100000, 'TCMC 30987'],
    ['h_lakeshore', 'Dr. Reshma Ali', 'MBBS, MD (Dermatology)', 8, 'female', ['English', 'Malayalam', 'Hindi'], 'sp_4', 70000, 60000, 'TCMC 60211'],
    ['h_lakeshore', 'Dr. George Varghese', 'MBBS, MS (Ortho)', 16, 'male', ['English', 'Malayalam'], 'sp_7', 90000, 75000, 'TCMC 33840'],
    ['h_lakeshore', 'Dr. Lakshmi Menon', 'MBBS, DGO', 12, 'female', ['English', 'Malayalam'], 'sp_6', 80000, 70000, 'TCMC 45512'],
    ['h_indira', 'Dr. Arjun Rao', 'MBBS, MD (Paediatrics)', 9, 'male', ['English', 'Kannada', 'Hindi'], 'sp_5', 70000, 60000, 'KMC 88123'],
    ['h_indira', 'Dr. Kavitha Reddy', 'MBBS', 6, 'female', ['English', 'Kannada', 'Telugu'], 'sp_1', 50000, 40000, 'KMC 91204'],
    ['h_indira', 'Dr. Vikram Shenoy', 'MBBS, MS (ENT)', 13, 'male', ['English', 'Kannada'], 'sp_8', 75000, 65000, 'KMC 70345'],
    ['h_indira', 'Dr. Fathima Begum', 'MBBS, MD (Dermatology)', 7, 'female', ['English', 'Hindi', 'Urdu'], 'sp_4', 65000, 55000, 'KMC 93311'],
    ['h_indira', 'Dr. Harish Kumar', 'MBBS, DM (Cardiology)', 20, 'male', ['English', 'Kannada'], 'sp_3', 110000, 95000, 'KMC 51200'],
    ['h_indira', 'Dr. Sneha Iyer', 'MBBS, MD (Medicine)', 10, 'female', ['English', 'Tamil', 'Kannada'], 'sp_2', 70000, 60000, 'KMC 84455'],
    ['h_lakeshore', 'Ann Mary Thomas', 'MSc Clinical Nutrition, RD', 7, 'female', ['English', 'Malayalam'], 'sp_diet', 0, 50000, 'IDA RD-1123'],
    ['h_indira', 'Pooja Hegde', 'MSc Nutrition & Dietetics', 5, 'female', ['English', 'Kannada', 'Hindi'], 'sp_diet', 0, 45000, 'IDA RD-2290'],
  ];
  ps.forEach((p, i) => db.providers.push({
    id: `pr_${i + 1}`, hospitalId: p[0], kind: p[6] === 'sp_diet' ? 'dietitian' : 'doctor', name: p[1], qualification: p[2], experienceYears: p[3], gender: p[4],
    languages: p[5], specialtyIds: [p[6]], clinicFeePaise: p[7], videoFeePaise: p[8], registrationNo: p[9], freeFollowUpDays: 7,
    status: 'active', ratingAvg: Math.round((4 + rand()) * 10) / 10, ratingCount: 20 + Math.floor(rand() * 300), about: '', userId: null, photoUrl: null,
  }));
  db.providers[3]!.status = 'on_leave';
  U({ id: 'u_doc', name: 'Dr. Anil Joseph', role: 'doctor', hospitalId: 'h_lakeshore', email: 'anil@lakeshore.in', phone: '+919811000010' });
  U({ id: 'u_doc2', name: 'Dr. Meera Krishnan', role: 'doctor', hospitalId: 'h_lakeshore', email: 'meera@lakeshore.in', phone: '+919811000011' });
  U({ id: 'u_diet', name: 'Ann Mary Thomas', role: 'dietitian', hospitalId: 'h_lakeshore', email: 'ann@lakeshore.in', phone: '+919811000012' });
  db.providers[0]!.userId = 'u_doc'; db.providers[1]!.userId = 'u_doc2'; db.providers[12]!.userId = 'u_diet';

  // Schedules: Lakeshore runs 7 days a week so the demo always has a live "today".
  for (const p of db.providers) {
    if (p.status === 'on_leave') continue;
    const diet = p.kind === 'dietitian';
    const days = p.hospitalId === 'h_lakeshore' ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6];
    for (const wd of days) {
      if (!diet) db.schedules.push({ id: id('sch'), providerId: p.id, weekday: wd, start: '09:00', end: '13:00', mode: 'clinic', slotMinutes: 15, perSlot: 1, branchId: null });
      if (wd !== 6 || diet) db.schedules.push({ id: id('sch'), providerId: p.id, weekday: wd, start: diet ? '10:00' : '16:00', end: diet ? '18:00' : '19:00', mode: 'video', slotMinutes: diet ? 30 : 15, perSlot: 1, branchId: null });
    }
  }
  db.leaves.push({ id: id('lv'), providerId: 'pr_4', from: istToUtc(shiftYmd(today, -2), '00:00'), to: istToUtc(shiftYmd(today, 5), '23:59'), reason: 'Conference' });

  const tests: [string, string, string[], string, number, number, boolean, number][] = [
    ['Full body checkup', 'FBC', ['CBC', 'Lipid profile', 'LFT', 'KFT', 'HbA1c', 'TSH'], 'Blood, urine', 10, 199900, true, 24],
    ['Thyroid profile', 'TFT', ['T3', 'T4', 'TSH'], 'Blood', 0, 59900, true, 12],
    ['Diabetes panel', 'DIAB', ['FBS', 'PPBS', 'HbA1c'], 'Blood', 10, 69900, true, 12],
    ['Lipid profile', 'LIPID', ['Total cholesterol', 'HDL', 'LDL', 'Triglycerides'], 'Blood', 12, 49900, true, 12],
    ['Complete blood count', 'CBC', ['Hb', 'WBC', 'Platelets', 'RBC indices'], 'Blood', 0, 34900, true, 6],
    ['Liver function test', 'LFT', ['Bilirubin', 'SGOT', 'SGPT', 'ALP', 'Albumin'], 'Blood', 0, 59900, true, 12],
    ['Kidney function test', 'KFT', ['Urea', 'Creatinine', 'Uric acid', 'Electrolytes'], 'Blood', 0, 59900, true, 12],
    ['Vitamin D', 'VITD', ['25-OH Vitamin D'], 'Blood', 0, 99900, true, 24],
    ['Vitamin B12', 'B12', ['Cobalamin'], 'Blood', 0, 79900, true, 24],
    ['HbA1c', 'HBA1C', ['Glycated haemoglobin'], 'Blood', 0, 44900, true, 12],
    ['Urine routine', 'URINE', ['Physical', 'Chemical', 'Microscopy'], 'Urine', 0, 19900, true, 6],
    ['Iron studies', 'IRON', ['Serum iron', 'TIBC', 'Ferritin'], 'Blood', 0, 89900, true, 24],
    ['Dengue NS1', 'NS1', ['NS1 antigen'], 'Blood', 0, 69900, false, 12],
  ];
  const mkTests = (hospitalId: string, list: typeof tests, f = 1) => list.forEach((t) => db.labTests.push({
    id: id('lt'), hospitalId, name: t[0], code: t[1], includes: t[2], sampleType: t[3], fastingHours: t[4], priceP: Math.round((t[5] * f) / 100) * 100, homeCollection: t[6], tatHours: t[7],
  }));
  mkTests('h_lakeshore', tests); mkTests('h_kora', tests.slice(0, 12), 0.9);

  const fam: [string, string, 'male' | 'female', number, [string, string, 'male' | 'female', number][]][] = [
    ['Arun Kumar', '+919900011101', 'male', 34, [['Lalitha Kumar', 'mother', 'female', 62]]],
    ['Priya Sebastian', '+919900011102', 'female', 52, [['Joel Sebastian', 'spouse', 'male', 55]]],
    ['Rajesh Iyer', '+919900011103', 'male', 41, [['Aditi Iyer', 'child', 'female', 9]]],
    ['Fathima Nazar', '+919900011104', 'female', 29, []],
    ['Ramesh Menon', '+919900011105', 'male', 47, [['Devi Menon', 'mother', 'female', 74], ['Kiran Menon', 'child', 'male', 12]]],
    ['Sneha Thomas', '+919900011106', 'female', 31, []],
    ['Kishore Devan', '+919900011107', 'male', 61, []],
    ['Meenakshi Raj', '+919900011108', 'female', 38, []],
  ];
  // Customers who never visited Lakeshore (walk-in privacy demo), added after booking seeding below.
  const lateFam: typeof fam = [['Neha Varma', '+919900011109', 'female', 36, [['Ravi Varma', 'spouse', 'male', 40], ['Isha Varma', 'child', 'female', 8]]]];
  for (const [name, phone, gender, age, members] of fam) {
    const u = U({ id: id('cu'), name, role: 'customer', phone });
    db.patients.push({ id: id('pt'), ownerUserId: u.id, name, phone, gender, age, relation: 'self' });
    for (const m of members) db.patients.push({ id: id('pt'), ownerUserId: u.id, name: m[0], phone, gender: m[2], age: m[3], relation: m[1] });
  }

  const reasons = ['Fever for 3 days', 'Diabetes review', 'Back pain', 'Thyroid follow-up', 'Chest discomfort on exertion', 'Skin rash', 'Knee pain after fall', 'Routine check', 'Cough and cold', 'BP review', 'Recurring headache'];
  const methods = ['UPI', 'card', 'UPI', 'netbanking', 'UPI'];
  const pathTo = (type: BookingType, mode: BookingMode, status: BookingStatus, online: boolean): BookingStatus[] => {
    const head: BookingStatus[] = online ? ['pending_payment', 'confirmed'] : ['confirmed'];
    const happy: BookingStatus[] = type === 'lab'
      ? mode === 'home' ? ['collector_assigned', 'collector_on_way', 'sample_collected', 'processing', 'report_ready'] : ['checked_in', 'sample_collected', 'processing', 'report_ready']
      : mode === 'video' ? ['waiting_room', 'in_call', 'completed'] : ['checked_in', 'with_doctor', 'completed'];
    if (status === 'pending_payment') return ['pending_payment'];
    if (status === 'payment_failed') return ['pending_payment', 'payment_failed'];
    const full = [...head, ...happy];
    const i = full.indexOf(status);
    if (i >= 0) return full.slice(0, i + 1);
    if (status === 'sample_rejected') return [...head, ...happy.slice(0, happy.indexOf('sample_collected') + 1), 'sample_rejected'];
    return [...head, status];
  };
  const actorFor = (to: BookingStatus, type: BookingType): { role: Role; userId: string | null } => {
    if (['confirmed', 'payment_failed', 'waiting_room'].includes(to)) return { role: 'system', userId: null };
    if (to === 'pending_payment' || to === 'cancelled_by_patient') return { role: 'customer', userId: null };
    if (['with_doctor', 'in_call', 'completed'].includes(to)) return { role: 'doctor', userId: 'u_doc' };
    if (to === 'collector_on_way') return { role: 'collector', userId: 'u_coll1' };
    if (type === 'lab') return { role: 'lab_staff', userId: 'u_lab' };
    return { role: 'front_desk', userId: 'u_desk' };
  };
  const mk = (o: { type: BookingType; mode: BookingMode; hospitalId: string; providerId?: string; testIds?: string[]; patientIdx: number; startsAt: string; status: BookingStatus; payMode?: T.PayMode; minutes?: number; token?: number }) => {
    const p = db.patients[o.patientIdx % db.patients.length]!;
    const prov = o.providerId ? db.providers.find((x) => x.id === o.providerId) : undefined;
    const tlist = (o.testIds ?? []).map((t) => db.labTests.find((x) => x.id === t)!).filter(Boolean);
    const fee = o.type === 'lab' ? tlist.reduce((a, t) => a + t.priceP, 0) : o.mode === 'video' ? prov!.videoFeePaise : prov!.clinicFeePaise;
    const payMode: T.PayMode = o.payMode ?? 'online';
    const q = quote(fee, { payMode });
    const code = CODE_PREFIX[o.type] + String(++db.seq[o.type]!).padStart(o.type === 'diet' ? 4 : 3, '0');
    const start = new Date(o.startsAt);
    const b: T.Booking = {
      id: id('bk'), code, type: o.type, mode: o.mode, status: o.status,
      patient: { id: p.id, name: p.name, phone: p.phone, gender: p.gender, age: p.age, relation: p.relation },
      customerId: p.ownerUserId, hospitalId: o.hospitalId, hospitalName: db.hospitals.find((h) => h.id === o.hospitalId)!.name, branchId: null,
      providerId: prov?.id ?? null, providerName: prov?.name ?? null, labTestIds: tlist.map((t) => t.id), testNames: tlist.map((t) => t.name),
      startsAt: start.toISOString(), endsAt: new Date(start.getTime() + (o.minutes ?? (o.type === 'lab' ? 60 : 15)) * 60000).toISOString(),
      payMode, paid: payMode === 'online' && !['pending_payment', 'payment_failed'].includes(o.status), paymentMethod: payMode === 'online' ? pick(methods) : null,
      feePaise: q.feePaise, platformFeePaise: q.platformFeePaise, discountPaise: q.discountPaise, totalPaise: q.totalPaise,
      notes: null, reason: o.type === 'lab' ? null : pick(reasons), cancelReason: null, cancelledBy: null, followUpOfId: null, rescheduledFromId: null,
      tokenNo: o.token ?? null, videoRoomId: o.mode === 'video' ? `room_${db.n + 1}` : null, collectorUserId: null, collectorName: null,
      address: o.mode === 'home' ? `${10 + Math.floor(rand() * 80)}, ${pick(['Panampilly Nagar', 'Kaloor', 'Vyttila', 'Edappally', 'Kakkanad'])}, Kochi` : null,
      visitCount: 1 + Math.floor(rand() * 4), hasConsent: rand() > 0.3, createdAt: new Date(start.getTime() - 2 * 86400000).toISOString(), checkedInAt: null,
    };
    const path = pathTo(o.type, o.mode, o.status, payMode === 'online');
    let prev: BookingStatus | null = null;
    path.forEach((st, i) => {
      const a = actorFor(st, o.type);
      const at = i === 0 ? b.createdAt : new Date(Math.min(start.getTime() + (i - 2) * 6 * 60000, now.getTime() - (path.length - i) * 60000)).toISOString();
      db.events.push({ id: id('ev'), bookingId: b.id, from: prev, to: st, actorUserId: a.userId, actorRole: a.role, at, reason: st === 'cancelled_by_clinic' ? 'Doctor unavailable' : null });
      if (st === 'checked_in') b.checkedInAt = at;
      prev = st;
    });
    if (['collector_assigned', 'collector_on_way', 'sample_collected', 'processing', 'report_ready', 'sample_rejected'].includes(o.status) && o.mode === 'home') {
      const c = o.patientIdx % 3 === 0 ? 'u_coll2' : 'u_coll1';
      b.collectorUserId = c; b.collectorName = db.users.find((u) => u.id === c)!.name;
    }
    if (b.status === 'cancelled_by_clinic') { b.cancelReason = 'Doctor unavailable'; b.cancelledBy = 'clinic'; }
    if (b.status === 'cancelled_by_patient') { b.cancelReason = 'Plans changed'; b.cancelledBy = 'patient'; }
    if (payMode === 'online' && o.status !== 'pending_payment') {
      const pay: T.Payment = { id: id('pay'), bookingId: b.id, gateway: 'razorpay', orderId: `order_${b.code}`, paymentId: o.status === 'payment_failed' ? null : `pay_${b.code}`,
        status: o.status === 'payment_failed' ? 'failed' : 'captured', amountPaise: b.totalPaise, method: b.paymentMethod!, capturedAt: o.status === 'payment_failed' ? null : b.createdAt };
      db.payments.push(pay);
      if (o.status === 'cancelled_by_clinic' || o.status === 'cancelled_by_patient') {
        const amt = o.status === 'cancelled_by_clinic' ? b.totalPaise : b.feePaise;
        db.refunds.push({ id: id('rf'), paymentId: pay.id, bookingId: b.id, bookingCode: b.code, amountPaise: amt, reason: o.status, initiatedBy: 'system', status: 'processed', gatewayRefundId: `rfnd_${b.code}`, utr: `UTR${400000 + db.n}`, createdAt: b.startsAt });
        pay.status = amt >= pay.amountPaise ? 'refunded' : 'partially_refunded';
      }
    }
    if (payMode === 'at_clinic' && ['checked_in', 'with_doctor', 'completed'].includes(o.status)) {
      b.paid = true;
      const m = (['cash', 'upi', 'card', 'upi'] as const)[db.n % 4]!;
      b.paymentMethod = m;
      db.payments.push({ id: id('pay'), bookingId: b.id, gateway: 'cash', orderId: `desk_${b.code}`, status: 'captured', amountPaise: b.totalPaise, method: m, capturedAt: b.checkedInAt });
    }
    db.bookings.push(b);
    return b;
  };

  const at = (d: number, hhmm: string) => istToUtc(shiftYmd(today, d), hhmm);
  const anil: [string, BookingStatus, T.PayMode?][] = [
    ['09:00', 'completed'], ['09:15', 'completed'], ['09:30', 'no_show', 'at_clinic'], ['09:45', 'completed'], ['10:00', 'with_doctor'],
    ['10:15', 'checked_in'], ['10:30', 'checked_in', 'at_clinic'], ['10:45', 'confirmed'], ['11:00', 'confirmed', 'at_clinic'], ['11:15', 'confirmed'],
    ['11:30', 'confirmed'], ['12:00', 'cancelled_by_patient'], ['12:15', 'confirmed', 'at_clinic'],
  ];
  anil.forEach(([t, st, pm], i) => mk({ type: 'doctor', mode: 'clinic', hospitalId: 'h_lakeshore', providerId: 'pr_1', patientIdx: i, startsAt: at(0, t), status: st, payMode: pm, token: i + 1 }));
  mk({ type: 'doctor', mode: 'video', hospitalId: 'h_lakeshore', providerId: 'pr_1', patientIdx: 3, startsAt: at(0, '16:00'), status: 'confirmed' });
  mk({ type: 'doctor', mode: 'video', hospitalId: 'h_lakeshore', providerId: 'pr_1', patientIdx: 5, startsAt: new Date(now.getTime() - 3 * 60000).toISOString(), status: 'waiting_room' });
  const meera: [string, BookingStatus, T.PayMode?][] = [['09:00', 'completed'], ['09:15', 'with_doctor'], ['09:30', 'checked_in'], ['09:45', 'confirmed', 'at_clinic'], ['10:00', 'confirmed'], ['10:30', 'cancelled_by_clinic']];
  meera.forEach(([t, st, pm], i) => mk({ type: 'doctor', mode: 'clinic', hospitalId: 'h_lakeshore', providerId: 'pr_2', patientIdx: i + 4, startsAt: at(0, t), status: st, payMode: pm, token: i + 1 }));
  mk({ type: 'doctor', mode: 'video', hospitalId: 'h_lakeshore', providerId: 'pr_3', patientIdx: 2, startsAt: at(0, '16:30'), status: 'confirmed' });
  mk({ type: 'doctor', mode: 'clinic', hospitalId: 'h_lakeshore', providerId: 'pr_5', patientIdx: 7, startsAt: at(0, '11:00'), status: 'confirmed', token: 1 });
  mk({ type: 'doctor', mode: 'clinic', hospitalId: 'h_lakeshore', providerId: 'pr_6', patientIdx: 8, startsAt: at(0, '09:30'), status: 'completed', token: 1 });
  mk({ type: 'diet', mode: 'video', hospitalId: 'h_lakeshore', providerId: 'pr_13', patientIdx: 1, startsAt: at(0, '10:30'), status: 'completed', minutes: 30 });
  mk({ type: 'diet', mode: 'video', hospitalId: 'h_lakeshore', providerId: 'pr_13', patientIdx: 9, startsAt: at(0, '16:00'), status: 'confirmed', minutes: 30 });
  mk({ type: 'diet', mode: 'video', hospitalId: 'h_lakeshore', providerId: 'pr_13', patientIdx: 10, startsAt: at(0, '17:00'), status: 'confirmed', minutes: 30 });
  const lt = db.labTests.filter((t) => t.hospitalId === 'h_lakeshore');
  const labs: [BookingMode, string, BookingStatus, number[]][] = [
    ['home', '07:00', 'sample_collected', [0]], ['home', '07:30', 'collector_on_way', [1]], ['home', '08:00', 'collector_assigned', [2]], ['home', '08:30', 'confirmed', [3, 4]],
    ['home', '09:00', 'confirmed', [7]], ['home', '06:30', 'processing', [0]], ['home', '06:00', 'report_ready', [5, 6]], ['lab_visit', '08:00', 'checked_in', [4]],
    ['lab_visit', '08:30', 'confirmed', [9]], ['lab_visit', '07:00', 'processing', [2]], ['home', '10:00', 'pending_payment', [1]], ['home', '07:15', 'sample_rejected', [8]],
    ['home', '11:00', 'collector_assigned', [3]],
  ];
  labs.forEach(([m, t, st, ix], i) => mk({ type: 'lab', mode: m, hospitalId: 'h_lakeshore', testIds: ix.map((k) => lt[k]!.id), patientIdx: i + 2, startsAt: at(0, t), status: st }));
  const ind: [string, string, BookingStatus, BookingMode][] = [
    ['pr_7', '09:00', 'completed', 'clinic'], ['pr_7', '09:15', 'with_doctor', 'clinic'], ['pr_7', '09:30', 'confirmed', 'clinic'], ['pr_8', '10:00', 'checked_in', 'clinic'],
    ['pr_9', '11:00', 'confirmed', 'clinic'], ['pr_11', '16:00', 'confirmed', 'video'], ['pr_12', '09:00', 'no_show', 'clinic'],
  ];
  ind.forEach(([p, t, st, m], i) => mk({ type: 'doctor', mode: m, hospitalId: 'h_indira', providerId: p, patientIdx: i + 3, startsAt: at(0, t), status: st, token: m === 'clinic' ? i + 1 : undefined }));
  for (let d = 1; d <= 6; d++) {
    mk({ type: 'doctor', mode: 'clinic', hospitalId: 'h_lakeshore', providerId: 'pr_1', patientIdx: d, startsAt: at(d, '10:00'), status: 'confirmed', token: 1 });
    mk({ type: 'doctor', mode: 'video', hospitalId: 'h_lakeshore', providerId: 'pr_1', patientIdx: d + 2, startsAt: at(d, '17:00'), status: 'confirmed' });
    if (d % 2) mk({ type: 'doctor', mode: 'clinic', hospitalId: 'h_lakeshore', providerId: 'pr_2', patientIdx: d + 4, startsAt: at(d, '09:30'), status: 'confirmed', token: 1 });
  }
  for (let d = 1; d <= 20; d++) {
    for (let k = 0; k < 3; k++) mk({ type: 'doctor', mode: k === 2 ? 'video' : 'clinic', hospitalId: k === 1 ? 'h_indira' : 'h_lakeshore', providerId: k === 1 ? 'pr_8' : `pr_${1 + ((d + k) % 3)}`, patientIdx: d + k, startsAt: at(-d, `${String(9 + k).padStart(2, '0')}:00`), status: 'completed' });
    mk({ type: 'lab', mode: 'home', hospitalId: 'h_lakeshore', testIds: [lt[d % lt.length]!.id], patientIdx: d, startsAt: at(-d, '07:30'), status: 'report_ready' });
  }
  mk({ type: 'doctor', mode: 'clinic', hospitalId: 'h_lakeshore', providerId: 'pr_3', patientIdx: 3, startsAt: at(-4, '10:00'), status: 'cancelled_by_clinic' });
  mk({ type: 'doctor', mode: 'clinic', hospitalId: 'h_lakeshore', providerId: 'pr_1', patientIdx: 6, startsAt: at(-9, '11:00'), status: 'no_show', payMode: 'at_clinic' });

  for (const b of db.bookings) {
    if (b.status === 'report_ready') db.reports.push({ id: id('rp'), bookingId: b.id, patientId: b.patient.id, fileKey: `reports/${b.code}.pdf`, status: 'ready', releasedAt: b.endsAt,
      summary: { inRange: 12 + Math.floor(rand() * 10), flagged: rand() > 0.5 ? [{ name: 'HbA1c', value: '7.4 %', range: '4.0–5.6 %' }] : [] } });
    if (b.status === 'completed' && b.type === 'doctor') db.prescriptions.push({ id: id('rx'), bookingId: b.id, providerId: b.providerId!, patientId: b.patient.id,
      diagnosis: b.reason ?? 'Review', medicines: [{ name: 'Paracetamol 650 mg', dose: '1 tab', frequency: '1-0-1', days: 3 }], advice: 'Plenty of fluids.', tests: [], followUpInDays: 7, signedAt: b.endsAt });
    if (b.providerId && b.hasConsent && !db.grants.some((g) => g.patientId === b.patient.id && g.providerId === b.providerId)) db.grants.push({ patientId: b.patient.id, providerId: b.providerId });
  }
  for (const [name, phone, gender, age, members] of lateFam) {
    const u = U({ id: id('cu'), name, role: 'customer', phone, email: 'neha.varma@example.in' });
    db.patients.push({ id: id('pt'), ownerUserId: u.id, name, phone, gender, age, relation: 'self' });
    for (const m of members) db.patients.push({ id: id('pt'), ownerUserId: u.id, name: m[0], phone, gender: m[2], age: m[3], relation: m[1] });
  }
  // Arun Kumar's son has never visited any hospital: hidden from the desk until Arun consents.
  const arun = db.users.find((u) => u.phone === '+919900011101')!;
  db.patients.push({ id: id('pt'), ownerUserId: arun.id, name: 'Rohan Kumar', phone: arun.phone, gender: 'male', age: 6, relation: 'child' });
  for (const b of db.bookings) b.hasConsent = !!b.providerId && db.grants.some((g) => g.patientId === b.patient.id && g.providerId === b.providerId);
  return db;
}
