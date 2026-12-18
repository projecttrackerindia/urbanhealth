/**
 * Seed (CONTRACT §11): 1 super admin (+ one login per role), 3 partners in Kochi and Bengaluru, 12 doctors across
 * 8 specialties, 2 dietitians, 25 lab tests, 1 lab with 2 collectors, 5 customers with family, ~60 bookings across
 * every status, 20 diet videos and a settled week. Bookings go through the real services with a shifted clock, so
 * ledger, refunds, events and settlements are exactly what production would write.
 *
 * WARNING: wipes all app tables first (except with --today, which only adds). Refuses to run with NODE_ENV=production.
 */
import { loadConfig } from '../src/config.js';
import { createDeps, setDeps } from '../src/deps.js';
import { prisma } from '../src/db.js';
import { clock } from '../src/lib/clock.js';
import { addDays, istDate, istToUtc, istWeekday, istTimeLabel } from '../src/lib/time.js';
import { withTx } from '../src/lib/effects.js';
import type { Actor } from '../src/lib/auth.js';
import { createBooking, onPaymentCaptured, reschedule } from '../src/services/bookings.js';
import { transition } from '../src/services/transition.js';
import { recordPaidAtClinic } from '../src/services/ledger.js';
import { providerSlots, labSlots, invalidateSlots } from '../src/services/slots.js';
import { refreshHospitalSearch } from '../src/services/search.js';
import { runSettlements, previousWeek, approveSettlement, paySettlement } from '../src/services/settlements.js';
import { textPdf } from '../src/lib/pdf.js';
import type { BookingStatus } from '@uh/shared';

const cfg = loadConfig();
if (cfg.NODE_ENV === 'production') throw new Error('Refusing to seed a production database');
// Seed always uses fake gateways and messaging, whatever the env says.
const d = createDeps({ ...cfg, PAYMENTS_MODE: 'test', OTP_MODE: 'test', notifyMode: 'test', STORAGE: cfg.STORAGE === 's3' ? 's3' : 'local', supportBot: 'fake' });
setDeps(d);
d.log.level = 'warn';

async function wipe() {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
  for (const s of ['booking_code_doctor_seq', 'booking_code_lab_seq', 'booking_code_diet_seq']) await prisma.$executeRawUnsafe(`SELECT setval('${s}', ${s === 'booking_code_doctor_seq' ? 4500 : s === 'booking_code_lab_seq' ? 200 : 80})`);
  if (d.redis) { const keys = await d.redis.keys('slots*'); if (keys.length) await d.redis.del(...keys); }
}

const SPECIALTIES = [
  ['General Physician', 'general-physician', 'stethoscope'], ['Paediatrics', 'paediatrics', 'baby'], ['Gynaecology', 'gynaecology', 'female'],
  ['Dermatology', 'dermatology', 'skin'], ['Cardiology', 'cardiology', 'heart'], ['Orthopaedics', 'orthopaedics', 'bone'], ['ENT', 'ent', 'ear'], ['Psychiatry', 'psychiatry', 'brain'],
] as const;

const LAB_TESTS: [string, string, string[], string, number, number, boolean, number][] = [
  ['Complete Blood Count (CBC)', 'CBC', ['Haemoglobin', 'WBC', 'RBC', 'Platelets', 'PCV', 'MCV'], 'Blood', 0, 35000, true, 12],
  ['Lipid Profile', 'LIPID', ['Total cholesterol', 'HDL', 'LDL', 'VLDL', 'Triglycerides'], 'Blood', 12, 60000, true, 24],
  ['HbA1c', 'HBA1C', ['Glycated haemoglobin', 'Estimated average glucose'], 'Blood', 0, 45000, true, 24],
  ['Fasting Blood Sugar', 'FBS', ['Glucose, fasting'], 'Blood', 10, 12000, true, 6],
  ['Post-prandial Blood Sugar', 'PPBS', ['Glucose, 2 hours after food'], 'Blood', 0, 12000, false, 6],
  ['Thyroid Profile (T3, T4, TSH)', 'THY3', ['T3', 'T4', 'TSH'], 'Blood', 0, 55000, true, 24],
  ['Liver Function Test', 'LFT', ['Bilirubin', 'SGOT', 'SGPT', 'ALP', 'Albumin', 'Globulin'], 'Blood', 8, 65000, true, 24],
  ['Kidney Function Test', 'KFT', ['Urea', 'Creatinine', 'Uric acid', 'BUN'], 'Blood', 0, 60000, true, 24],
  ['Vitamin D (25-OH)', 'VITD', ['25-hydroxy vitamin D'], 'Blood', 0, 120000, true, 48],
  ['Vitamin B12', 'VITB12', ['Cobalamin'], 'Blood', 0, 90000, true, 48],
  ['Urine Routine', 'URINE', ['Colour', 'pH', 'Protein', 'Sugar', 'Pus cells', 'RBC'], 'Urine', 0, 15000, true, 12],
  ['Iron Studies', 'IRON', ['Serum iron', 'TIBC', 'Ferritin', 'Transferrin saturation'], 'Blood', 8, 95000, true, 24],
  ['C-Reactive Protein (CRP)', 'CRP', ['CRP, quantitative'], 'Blood', 0, 40000, true, 12],
  ['ESR', 'ESR', ['Erythrocyte sedimentation rate'], 'Blood', 0, 10000, true, 6],
  ['Dengue NS1 Antigen', 'DENGNS1', ['NS1 antigen'], 'Blood', 0, 60000, true, 12],
  ['Malaria Antigen', 'MAL', ['P. falciparum', 'P. vivax'], 'Blood', 0, 50000, true, 12],
  ['Uric Acid', 'URIC', ['Serum uric acid'], 'Blood', 0, 18000, true, 12],
  ['Serum Electrolytes', 'ELEC', ['Sodium', 'Potassium', 'Chloride'], 'Blood', 0, 35000, true, 12],
  ['Blood Group and Rh', 'BGRP', ['ABO group', 'Rh type'], 'Blood', 0, 10000, true, 6],
  ['PSA (Prostate Specific Antigen)', 'PSA', ['Total PSA'], 'Blood', 0, 80000, true, 24],
  ['Serum Calcium', 'CALC', ['Total calcium'], 'Blood', 0, 20000, true, 12],
  ['Widal Test (Typhoid)', 'WIDAL', ['S. typhi O', 'S. typhi H'], 'Blood', 0, 25000, true, 12],
  ['Stool Routine', 'STOOL', ['Colour', 'Consistency', 'Ova', 'Cysts', 'Occult blood'], 'Stool', 0, 20000, false, 24],
  ['Diabetes Care Package', 'PKG-DIA', ['Fasting sugar', 'HbA1c', 'Lipid profile', 'Creatinine', 'Urine routine'], 'Blood, Urine', 12, 150000, true, 24],
  ['Full Body Checkup', 'PKG-FBC', ['CBC', 'Lipid profile', 'LFT', 'KFT', 'Thyroid', 'HbA1c', 'Vitamin D', 'Urine routine'], 'Blood, Urine', 12, 299900, true, 48],
];

const VIDEOS: [string, string, string, string[], number][] = [
  ['Kerala red rice kanji, the light way', 'Kanji with payar', 'Kerala', ['veg', 'vegan', 'diabetes'], 540],
  ['Ragi mudde with soppu saaru', 'Ragi mudde', 'Karnataka', ['veg', 'vegan', 'diabetes', 'weight_loss'], 720],
  ['Oats upma in 10 minutes', 'Oats upma', 'South India', ['veg', 'weight_loss', 'jain'], 480],
  ['Avial with less coconut', 'Avial', 'Kerala', ['veg', 'heart'], 660],
  ['Grilled meen pollichathu', 'Fish pollichathu', 'Kerala', ['nonveg', 'heart', 'high_protein'], 900],
  ['Moong dal chilla for breakfast', 'Moong chilla', 'North India', ['veg', 'high_protein', 'jain'], 420],
  ['Egg bhurji with millet roti', 'Egg bhurji', 'Pan India', ['egg', 'high_protein'], 510],
  ['Puttu with kadala curry (low oil)', 'Puttu and kadala', 'Kerala', ['veg', 'vegan'], 780],
  ['Bisi bele bath with millets', 'Millet bisi bele bath', 'Karnataka', ['veg', 'diabetes'], 840],
  ['Chicken stew for recovery', 'Chicken stew', 'Kerala', ['nonveg', 'high_protein'], 960],
  ['Sprouts salad, three ways', 'Sprouts salad', 'Pan India', ['veg', 'vegan', 'weight_loss'], 360],
  ['Neer dosa with vegetable kurma', 'Neer dosa', 'Karnataka', ['veg', 'vegan'], 600],
  ['Thoran: cabbage and beans', 'Cabbage thoran', 'Kerala', ['veg', 'vegan', 'diabetes', 'weight_loss'], 390],
  ['Paneer tikka in an air fryer', 'Paneer tikka', 'North India', ['veg', 'high_protein'], 570],
  ['Jowar roti and palya', 'Jowar roti', 'Karnataka', ['veg', 'vegan', 'diabetes'], 690],
  ['Kozhukatta, steamed sweet', 'Kozhukatta', 'Kerala', ['veg', 'vegan'], 630],
  ['Egg curry with less oil', 'Mutta curry', 'Kerala', ['egg'], 720],
  ['Curd rice with pomegranate', 'Curd rice', 'South India', ['veg', 'jain'], 300],
  ['Sambar for the week (batch cook)', 'Sambar', 'South India', ['veg', 'vegan', 'heart'], 1020],
  ['Ragi malt for kids and elders', 'Ragi malt', 'Karnataka', ['veg', 'diabetes'], 330],
];

/** PLACEHOLDER YouTube ids (not real videos): replace them in the admin diet CMS before launch. */
const ytId = (i: number) => `PLACEHOLD${String(i).padStart(2, '0')}`;

type Ctx = Awaited<ReturnType<typeof base>>;

async function base() {
  const specs = await Promise.all(SPECIALTIES.map(([name, slug, icon]) => prisma.specialty.create({ data: { name, slug, icon } })));
  await prisma.language.createMany({ data: [['en', 'English'], ['ml', 'Malayalam'], ['kn', 'Kannada'], ['hi', 'Hindi'], ['ta', 'Tamil']].map(([code, name]) => ({ code: code!, name: name! })) });
  const spec = (slug: string) => specs.find((s) => s.slug === slug)!.id;

  // ---------- UH staff ----------
  const uh = {
    super: await prisma.user.create({ data: { name: 'Nisha Varma', phone: '+919000000001', email: 'super@urbanhealth.in', role: 'uh_super', profileComplete: true } }),
    ops: await prisma.user.create({ data: { name: 'Karthik Menon', phone: '+919000000002', email: 'ops@urbanhealth.in', role: 'uh_ops', profileComplete: true } }),
    support: await prisma.user.create({ data: { name: 'Divya Raj', phone: '+919000000003', email: 'support@urbanhealth.in', role: 'uh_support', profileComplete: true } }),
    finance: await prisma.user.create({ data: { name: 'Suresh Babu', phone: '+919000000004', email: 'finance@urbanhealth.in', role: 'uh_finance', profileComplete: true } }),
  };

  // ---------- Partners ----------
  const kochi = await prisma.hospital.create({ data: {
    name: 'Periyar Health Hospital', slug: 'periyar-health-kochi', type: 'hospital', status: 'live', city: 'Kochi', area: 'Kadavanthra', lat: 9.9663, lng: 76.2989,
    gstin: '32AABCP1234F1Z5', pan: 'AABCP1234F', bankAccountRef: 'acc_PeriyarDemo01', bankName: 'Federal Bank', bankLast4: '4417', bankLinkedAt: new Date(), commissionBps: 1000, phone: '+914842200100', email: 'desk@periyarhealth.example',
    about: 'A 120-bed multi-speciality hospital in Kadavanthra with outpatient clinics six days a week.', agreementAcceptedAt: new Date(), onboarding: { 1: true, 2: true, 3: true, 4: true, 5: true, 6: { signatoryName: 'Dr. Mathew Chacko' } },
  } });
  const blr = await prisma.hospital.create({ data: {
    name: 'Jayanagar Family Clinic', slug: 'jayanagar-family-clinic', type: 'clinic', status: 'live', city: 'Bengaluru', area: 'Jayanagar', lat: 12.925, lng: 77.5938,
    gstin: '29AAFCJ5678K1Z2', pan: 'AAFCJ5678K', bankAccountRef: 'acc_JayanagarDemo1', bankName: 'Canara Bank', bankLast4: '0932', bankLinkedAt: new Date(), commissionBps: 1200, phone: '+918041100200', email: 'hello@jayanagarclinic.example',
    about: 'Family clinic for children and adults, with a nutrition desk.', agreementAcceptedAt: new Date(), onboarding: { 1: true, 2: true, 3: true, 4: true, 5: true, 6: { signatoryName: 'Dr. Ramesh Bhat' } },
  } });
  const lab = await prisma.hospital.create({ data: {
    name: 'Malabar Diagnostics', slug: 'malabar-diagnostics-kochi', type: 'lab', status: 'live', city: 'Kochi', area: 'Edappally', lat: 10.0261, lng: 76.3125,
    gstin: '32AAGCM9012L1Z8', pan: 'AAGCM9012L', bankAccountRef: 'acc_MalabarDemo001', bankName: 'South Indian Bank', bankLast4: '2268', bankLinkedAt: new Date(), commissionBps: 1500, labSlotMinutes: 30, labPerSlot: 4, homePerSlot: 2,
    homePincodes: ['682024', '682020', '682036', '682030', '682017', '682019', '682021'], agreementAcceptedAt: new Date(), onboarding: { 1: true, 2: true, 3: true, 4: { offersLab: true, homeCollection: true }, 5: true, 6: { signatoryName: 'Anil Kumar' } },
  } });
  await prisma.hospital.create({ data: { name: 'Marine Drive Skin Clinic', slug: 'marine-drive-skin', type: 'clinic', status: 'in_review', city: 'Kochi', area: 'Marine Drive', gstin: '32AAHCM1111A1Z1', pan: 'AAHCM1111A', agreementAcceptedAt: new Date(), onboarding: { 1: true, 2: true, 5: true, 6: { signatoryName: 'Dr. Leena Paul' } } } });

  const kochiBranch = await prisma.branch.create({ data: { hospitalId: kochi.id, name: 'Main OP block', line1: 'Sahodaran Ayyappan Road', area: 'Kadavanthra', city: 'Kochi', pincode: '682020', lat: 9.9663, lng: 76.2989, phone: '+914842200100' } });
  const blrBranch = await prisma.branch.create({ data: { hospitalId: blr.id, name: 'Jayanagar 4th Block', line1: '11th Main Road, 4th Block', area: 'Jayanagar', city: 'Bengaluru', pincode: '560011', lat: 12.925, lng: 77.5938, phone: '+918041100200' } });
  const labBranch = await prisma.branch.create({ data: { hospitalId: lab.id, name: 'Edappally centre', line1: 'NH 66, near Lulu junction', area: 'Edappally', city: 'Kochi', pincode: '682024', lat: 10.0261, lng: 76.3125,
    openHours: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((w) => [String(w), w === 0 ? [['07:00', '12:00']] : [['07:00', '18:00']]])) } });
  for (const [h, kinds] of [[kochi, ['clinical_establishment', 'gst', 'pan', 'cancelled_cheque', 'agreement']], [blr, ['clinical_establishment', 'gst', 'pan', 'cancelled_cheque', 'agreement']], [lab, ['clinical_establishment', 'lab_accreditation', 'gst', 'pan', 'cancelled_cheque', 'agreement']]] as const) {
    for (const k of kinds) {
      const key = `partner_document/${h.id}/${k}.pdf`;
      await d.storage.put(key, textPdf(`${h.name}: ${k.replace(/_/g, ' ')}`, ['Demo document for the seed data set.']), 'application/pdf');
      await prisma.partnerDocument.create({ data: { hospitalId: h.id, kind: k, fileKey: key, fileName: `${k}.pdf`, status: 'verified', expiresAt: k === 'clinical_establishment' ? new Date(Date.now() + 400 * 86_400_000) : null } });
    }
  }

  // ---------- Providers ----------
  type P = [string, string, string, number, 'male' | 'female', string[], string, number, number];
  const kochiDocs: P[] = [
    ['Dr. Anjali Menon', 'MBBS, MD (General Medicine)', 'TCMC/2009/11234', 14, 'female', ['en', 'ml', 'hi'], 'general-physician', 50000, 40000],
    ['Dr. Thomas Kurian', 'MBBS, MD, DM (Cardiology)', 'TCMC/2003/08812', 21, 'male', ['en', 'ml'], 'cardiology', 90000, 80000],
    ['Dr. Lakshmi Nair', 'MBBS, MS (Obstetrics & Gynaecology)', 'TCMC/2008/10021', 16, 'female', ['en', 'ml', 'ta'], 'gynaecology', 70000, 60000],
    ['Dr. Arun Pillai', 'MBBS, MS (Orthopaedics)', 'TCMC/2011/12876', 12, 'male', ['en', 'ml'], 'orthopaedics', 70000, 60000],
    ['Dr. Fathima Rasheed', 'MBBS, DCH, MD (Paediatrics)', 'TCMC/2012/13320', 11, 'female', ['en', 'ml', 'hi'], 'paediatrics', 60000, 50000],
    ['Dr. Joseph Varghese', 'MBBS, MS (ENT)', 'TCMC/2006/09654', 18, 'male', ['en', 'ml'], 'ent', 60000, 50000],
    ['Dr. Meera Krishnan', 'MBBS, MD (Dermatology)', 'TCMC/2014/14502', 9, 'female', ['en', 'ml', 'ta'], 'dermatology', 65000, 55000],
  ];
  const blrDocs: P[] = [
    ['Dr. Rahul Rao', 'MBBS, MD (Internal Medicine)', 'KMC/2010/88123', 13, 'male', ['en', 'kn', 'hi'], 'general-physician', 60000, 50000],
    ['Dr. Kavya Reddy', 'MBBS, DDVL', 'KMC/2013/90011', 10, 'female', ['en', 'kn', 'te'], 'dermatology', 80000, 70000],
    ['Dr. Sandeep Hegde', 'MBBS, MD (Psychiatry)', 'KMC/2009/86540', 15, 'male', ['en', 'kn'], 'psychiatry', 120000, 100000],
    ['Dr. Priya Shetty', 'MBBS, MD (Paediatrics)', 'KMC/2012/89432', 12, 'female', ['en', 'kn', 'hi'], 'paediatrics', 70000, 60000],
    ['Dr. Vikram Gowda', 'MBBS, MD, DM (Cardiology)', 'KMC/2005/82211', 19, 'male', ['en', 'kn', 'hi'], 'cardiology', 110000, 90000],
  ];
  const mkProvider = async (h: typeof kochi, branchId: string, p: P, kind: 'doctor' | 'dietitian', days: number[], videoDaily: boolean) => {
    const prov = await prisma.provider.create({ data: {
      hospitalId: h.id, kind, name: p[0], qualification: p[1], registrationNo: p[2], experienceYears: p[3], gender: p[4], languages: p[5], specialtyIds: p[6] ? [spec(p[6])] : [],
      clinicFeePaise: p[7], videoFeePaise: p[8], about: `${p[0].replace('Dr. ', '')} has ${p[3]} years of experience.`, photoUrl: `https://i.pravatar.cc/300?u=${encodeURIComponent(p[2])}`,
    } });
    const rows = [];
    if (kind === 'doctor') {
      for (const w of days) rows.push({ providerId: prov.id, branchId, weekday: w, start: '09:00', end: '13:00', mode: 'clinic' as const, slotMinutes: 15, perSlot: 1 });
      for (const w of days) rows.push({ providerId: prov.id, branchId, weekday: w, start: '16:00', end: '18:00', mode: 'clinic' as const, slotMinutes: 15, perSlot: 1 });
      if (videoDaily) for (const w of [0, 1, 2, 3, 4, 5, 6]) rows.push({ providerId: prov.id, branchId: null, weekday: w, start: '19:00', end: '21:00', mode: 'video' as const, slotMinutes: 15, perSlot: 1 });
    } else {
      for (const w of [0, 1, 2, 3, 4, 5, 6]) rows.push({ providerId: prov.id, branchId: null, weekday: w, start: '10:00', end: '13:00', mode: 'video' as const, slotMinutes: 30, perSlot: 1 });
      for (const w of days) rows.push({ providerId: prov.id, branchId, weekday: w, start: '15:00', end: '17:00', mode: 'clinic' as const, slotMinutes: 30, perSlot: 1 });
    }
    await prisma.schedule.createMany({ data: rows });
    return prov;
  };
  const allDays = [0, 1, 2, 3, 4, 5, 6];
  const monSat = [1, 2, 3, 4, 5, 6];
  const kDocs = [];
  for (const [i, p] of kochiDocs.entries()) kDocs.push(await mkProvider(kochi, kochiBranch.id, p, 'doctor', i === 0 ? allDays : monSat, i < 3));
  const bDocs = [];
  for (const [i, p] of blrDocs.entries()) bDocs.push(await mkProvider(blr, blrBranch.id, p, 'doctor', i === 0 ? allDays : monSat, i < 2));
  const dietK = await mkProvider(kochi, kochiBranch.id, ['Sreeja Mohan', 'MSc (Food Science & Nutrition), RD', 'IDA/RD/2015/0412', 9, 'female', ['en', 'ml'], '', 0, 0] as unknown as P, 'dietitian', monSat, true);
  await prisma.provider.update({ where: { id: dietK.id }, data: { clinicFeePaise: 60000, videoFeePaise: 50000 } });
  const dietB = await mkProvider(blr, blrBranch.id, ['Neha Kamath', 'MSc (Clinical Nutrition), CDE', 'IDA/RD/2014/0388', 11, 'female', ['en', 'kn', 'hi'], '', 0, 0] as unknown as P, 'dietitian', monSat, true);
  await prisma.provider.update({ where: { id: dietB.id }, data: { clinicFeePaise: 70000, videoFeePaise: 60000 } });

  const tests = [];
  for (const t of LAB_TESTS) tests.push(await prisma.labTest.create({ data: { hospitalId: lab.id, name: t[0], code: t[1], includes: t[2], sampleType: t[3], fastingHours: t[4], priceP: t[5], homeCollection: t[6], tatHours: t[7] } }));

  // ---------- Partner staff (one login per role) ----------
  const staff = {
    kochiAdmin: await prisma.user.create({ data: { name: 'Mathew Chacko', phone: '+919100000001', email: 'admin@periyarhealth.example', role: 'hospital_admin', hospitalId: kochi.id, profileComplete: true } }),
    kochiDesk: await prisma.user.create({ data: { name: 'Bindu Suresh', phone: '+919100000002', role: 'front_desk', hospitalId: kochi.id, profileComplete: true } }),
    kochiDoctor: await prisma.user.create({ data: { name: 'Dr. Anjali Menon', phone: '+919100000003', email: 'anjali.menon@periyarhealth.example', role: 'doctor', hospitalId: kochi.id, profileComplete: true } }),
    kochiDietitian: await prisma.user.create({ data: { name: 'Sreeja Mohan', phone: '+919100000004', role: 'dietitian', hospitalId: kochi.id, profileComplete: true } }),
    blrAdmin: await prisma.user.create({ data: { name: 'Ramesh Bhat', phone: '+919200000001', email: 'admin@jayanagarclinic.example', role: 'hospital_admin', hospitalId: blr.id, profileComplete: true } }),
    blrDesk: await prisma.user.create({ data: { name: 'Shwetha Rao', phone: '+919200000002', role: 'front_desk', hospitalId: blr.id, profileComplete: true } }),
    blrDoctor: await prisma.user.create({ data: { name: 'Dr. Rahul Rao', phone: '+919200000003', role: 'doctor', hospitalId: blr.id, profileComplete: true } }),
    blrDietitian: await prisma.user.create({ data: { name: 'Neha Kamath', phone: '+919200000004', role: 'dietitian', hospitalId: blr.id, profileComplete: true } }),
    labAdmin: await prisma.user.create({ data: { name: 'Anil Kumar', phone: '+919300000001', email: 'admin@malabardiagnostics.example', role: 'hospital_admin', hospitalId: lab.id, profileComplete: true } }),
    labStaff: await prisma.user.create({ data: { name: 'Reshma P', phone: '+919300000002', role: 'lab_staff', hospitalId: lab.id, profileComplete: true } }),
    collector1: await prisma.user.create({ data: { name: 'Biju Joseph', phone: '+919300000003', role: 'collector', hospitalId: lab.id, profileComplete: true } }),
    collector2: await prisma.user.create({ data: { name: 'Sajeev K', phone: '+919300000004', role: 'collector', hospitalId: lab.id, profileComplete: true } }),
  };
  await prisma.provider.update({ where: { id: kDocs[0]!.id }, data: { userId: staff.kochiDoctor.id } });
  await prisma.provider.update({ where: { id: dietK.id }, data: { userId: staff.kochiDietitian.id } });
  await prisma.provider.update({ where: { id: bDocs[0]!.id }, data: { userId: staff.blrDoctor.id } });
  await prisma.provider.update({ where: { id: dietB.id }, data: { userId: staff.blrDietitian.id } });

  // ---------- Customers + family ----------
  type C = { name: string; phone: string; email?: string; gender: 'male' | 'female'; dob: string; city: string; addr: [string, string, string, string, number, number]; family: [string, 'mother' | 'father' | 'spouse' | 'child', 'male' | 'female', string][] };
  const people: C[] = [
    { name: 'Ravi Kumar', phone: '+919876500001', email: 'ravi.kumar@example.com', gender: 'male', dob: '1988-04-12', city: 'Kochi', addr: ['14/220, Panampilly Avenue', 'Panampilly Nagar', 'Kochi', '682036', 9.9591, 76.2959], family: [['Sarojini Kumar', 'mother', 'female', '1958-09-02'], ['Ananya Kumar', 'child', 'female', '2017-01-20']] },
    { name: 'Deepa Thomas', phone: '+919876500002', email: 'deepa.thomas@example.com', gender: 'female', dob: '1991-11-03', city: 'Kochi', addr: ['Flat 5B, Infopark Residency', 'Kakkanad', 'Kochi', '682030', 10.0159, 76.3419], family: [['George Thomas', 'spouse', 'male', '1989-06-15']] },
    { name: 'Arjun Iyer', phone: '+919876500003', gender: 'male', dob: '1993-02-21', city: 'Bengaluru', addr: ['42, 5th Cross, 6th Block', 'Koramangala', 'Bengaluru', '560095', 12.9352, 77.6245], family: [['Venkatesh Iyer', 'father', 'male', '1960-07-30']] },
    { name: 'Sneha Patil', phone: '+919876500004', email: 'sneha.patil@example.com', gender: 'female', dob: '1990-08-09', city: 'Bengaluru', addr: ['221, 27th Main, Sector 2', 'HSR Layout', 'Bengaluru', '560102', 12.9116, 77.6474], family: [['Aarav Patil', 'child', 'male', '2019-05-11']] },
    { name: 'Mohammed Shafi', phone: '+919876500005', gender: 'male', dob: '1985-12-01', city: 'Kochi', addr: ['Shafi Manzil, Changampuzha Nagar', 'Edappally', 'Kochi', '682024', 10.0244, 76.3089], family: [['Ayesha Shafi', 'spouse', 'female', '1988-03-18']] },
  ];
  const customers: { user: Awaited<ReturnType<typeof prisma.user.create>>; self: Awaited<ReturnType<typeof prisma.patient.create>>; family: Awaited<ReturnType<typeof prisma.patient.create>>[]; addr: Awaited<ReturnType<typeof prisma.address.create>> }[] = [];
  for (const [ci, c] of people.entries()) {
    const u = await prisma.user.create({ data: { name: c.name, phone: c.phone, email: c.email, gender: c.gender, dob: new Date(c.dob), city: c.city, role: 'customer', profileComplete: true } });
    const self = await prisma.patient.create({ data: { ownerUserId: u.id, name: c.name, relation: 'self', gender: c.gender, dob: new Date(c.dob), bloodGroup: ['O+', 'B+', 'A+', 'AB+', 'O-'][ci] } });
    const fam = [];
    for (const f of c.family) fam.push(await prisma.patient.create({ data: { ownerUserId: u.id, name: f[0], relation: f[1], gender: f[2], dob: new Date(f[3]) } }));
    const addr = await prisma.address.create({ data: { userId: u.id, label: 'Home', line1: c.addr[0], area: c.addr[1], city: c.addr[2], pincode: c.addr[3], lat: c.addr[4], lng: c.addr[5] } });
    customers.push({ user: u, self, family: fam, addr });
  }

  for (const [i, v] of VIDEOS.entries()) {
    await prisma.dietVideo.create({ data: { title: v[0], dishName: v[1], region: v[2], dietTags: v[3], youtubeId: ytId(i + 1), durationSec: v[4], published: i < 18,
      steps: ['PLACEHOLDER VIDEO: set the real YouTube id in the admin diet CMS', 'Wash and prep the ingredients', 'Cook on medium heat with minimal oil', 'Season lightly and serve warm'] } });
  }
  await prisma.dietPreference.create({ data: { userId: customers[0]!.user.id, goal: 'Lower blood sugar', type: 'nonveg', region: 'Kerala', allergies: [], mealsPerDay: 4 } });
  await prisma.dietPreference.create({ data: { userId: customers[3]!.user.id, goal: 'Lose weight', type: 'veg', region: 'Karnataka', allergies: ['peanuts'], mealsPerDay: 3 } });

  for (const h of [kochi, blr, lab]) await refreshHospitalSearch(h.id);
  return { uh, kochi, blr, lab, kDocs, bDocs, dietK, dietB, tests, staff, customers };
}

// ---------- Booking helpers driven by the real services ----------
const SYS: Actor = { userId: null, role: 'system', hospitalId: null };
const act = (u: { id: string; role: string; hospitalId: string | null }): Actor => ({ userId: u.id, role: u.role as Actor['role'], hospitalId: u.hospitalId });

async function slotAt(providerId: string, date: string, mode: 'clinic' | 'video', index: number) {
  const s = (await providerSlots(providerId, date, mode, { fresh: true })).filter((x) => x.available);
  return s[Math.min(index, s.length - 1)];
}

/** Create a booking as if made `leadHours` before its start, pay it, then walk it through `path` at the start time. */
async function book(ctx: Ctx, o: {
  customer: number; patient?: 'self' | number; providerId?: string; tests?: string[]; mode: 'clinic' | 'video' | 'home' | 'lab_visit'; date: string; slot: number;
  payMode?: 'online' | 'at_clinic'; pay?: 'captured' | 'failed' | 'none'; path?: [BookingStatus, Actor, string?][]; leadHours?: number; justNow?: boolean;
}) {
  const c = ctx.customers[o.customer]!;
  const patientId = o.patient === undefined || o.patient === 'self' ? c.self.id : c.family[o.patient]!.id;
  const lead = (o.leadHours ?? 48) * 3_600_000;
  // Pick the slot as seen at booking time.
  clock.set(new Date(istToUtc(o.date, '00:00').getTime() - lead));
  let startsAt: string;
  let type: 'doctor' | 'lab' | 'diet';
  if (o.tests) {
    const s = (await labSlots(ctx.lab.id, o.date, o.mode as 'home' | 'lab_visit', { fresh: true })).filter((x) => x.available);
    startsAt = s[Math.min(o.slot, s.length - 1)]!.startsAt;
    type = 'lab';
  } else {
    const s = await slotAt(o.providerId!, o.date, o.mode as 'clinic' | 'video', o.slot);
    if (!s) throw new Error(`no slot for ${o.providerId} on ${o.date}`);
    startsAt = s.startsAt;
    const p = await prisma.provider.findUniqueOrThrow({ where: { id: o.providerId! } });
    type = p.kind === 'dietitian' ? 'diet' : 'doctor';
  }
  // Times are never in the future and always increase: a booking is made at most `lead` before its start and
  // at least 2 h before the real now; each later step is clamped to the real now.
  const realNow = Date.now();
  const createdAt = o.justNow ? realNow - 5 * 60_000 : Math.min(new Date(startsAt).getTime() - lead, realNow - 2 * 3_600_000 - Math.floor(Math.random() * 3_600_000));
  clock.set(new Date(createdAt));
  const { booking } = await createBooking(act(c.user), c.user.id, {
    type, mode: o.mode, patientId, providerId: o.providerId, labTestIds: o.tests, startsAt, payMode: o.payMode ?? 'online', addressId: o.mode === 'home' ? c.addr.id : undefined,
  });
  await prisma.booking.update({ where: { id: booking.id }, data: { createdAt: clock.now() } });
  const pay = o.pay ?? 'captured';
  if (booking.status === 'pending_payment' && pay !== 'none') {
    const p = await prisma.payment.findFirstOrThrow({ where: { bookingId: booking.id } });
    clock.set(new Date(clock.now().getTime() + 60_000));
    if (pay === 'captured') await onPaymentCaptured({ orderId: p.orderId, paymentId: `pay_seed_${booking.code}`, amountPaise: p.amountPaise, method: ['upi', 'card', 'netbanking'][booking.code.length % 3] });
    else await withTx((tx, fx) => transition(tx, fx, booking.id, 'payment_failed', SYS, { reason: 'payment window expired' }));
  }
  let last = clock.now().getTime();
  let t = new Date(startsAt).getTime() - 5 * 60_000;
  const steps = o.path ?? [];
  for (const [i, [to, a, reason]] of steps.entries()) {
    let want: number;
    if (to === 'cancelled_by_patient') want = new Date(startsAt).getTime() - 6 * 3_600_000;
    else { want = t; t += 7 * 60_000; }
    const at = Math.max(last + 60_000, Math.min(want, realNow - (steps.length - i) * 60_000));
    last = at;
    clock.set(new Date(at));
    await withTx(async (tx, fx) => {
      const b = await tx.booking.findUniqueOrThrow({ where: { id: booking.id } });
      const collect = to === 'checked_in' && b.payMode === 'at_clinic' && b.type !== 'lab';
      const u = await transition(tx, fx, booking.id, to, a, { reason: reason ?? undefined, patch: {
        ...(collect ? { paidAtClinic: true } : {}),
        ...(to === 'collector_assigned' ? { collectorUserId: ctx.staff.collector1.id, collectorEtaMin: 25 } : {}),
      } });
      if (collect) await recordPaidAtClinic(tx, u, await tx.hospital.findUniqueOrThrow({ where: { id: u.hospitalId } }));
    });
  }
  clock.reset();
  return prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
}

async function main() {
  const t0 = Date.now();
  await wipe();
  const ctx = await base();
  const { kDocs, bDocs, dietK, dietB, tests, staff, uh } = ctx;
  const today = istDate(new Date());
  const prevWeek = previousWeek(new Date());
  const lastWeekDay = (n: number) => addDays(istDate(prevWeek.from), n); // 0 = Monday of last week
  const dayIn = (n: number) => addDays(today, n);
  const monSatDate = (n: number) => { let dd = dayIn(n); while (istWeekday(dd) === 0) dd = addDays(dd, 1); return dd; };

  const desk = act(staff.kochiDesk), bdesk = act(staff.blrDesk);
  const kdoc = act(staff.kochiDoctor), bdoc = act(staff.blrDoctor), kdiet = act(staff.kochiDietitian), bdiet = act(staff.blrDietitian);
  const labS = act(staff.labStaff), coll = act(staff.collector1), kadmin = act(staff.kochiAdmin);
  // Doctors without their own login still need an actor for walking states: use a short-lived provider user.
  const docUser = async (providerId: string) => {
    const p = await prisma.provider.findUniqueOrThrow({ where: { id: providerId } });
    if (p.userId) return act((await prisma.user.findUniqueOrThrow({ where: { id: p.userId } })) as any);
    const u = await prisma.user.create({ data: { name: p.name, role: p.kind, hospitalId: p.hospitalId, phone: `+9194${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`, profileComplete: true } });
    await prisma.provider.update({ where: { id: p.id }, data: { userId: u.id } });
    return act(u as any);
  };
  const clinicDone = async (pid: string, dsk: Actor): Promise<[BookingStatus, Actor][]> => { const dr = await docUser(pid); return [['checked_in', dsk], ['with_doctor', dr], ['completed', dr]]; };
  const videoDone = async (pid: string): Promise<[BookingStatus, Actor][]> => { const dr = await docUser(pid); return [['in_call', dr], ['completed', dr]]; };
  const labHomeDone: [BookingStatus, Actor][] = [['collector_assigned', labS], ['collector_on_way', coll], ['sample_collected', coll], ['processing', labS], ['report_ready', labS]];
  const labVisitDone: [BookingStatus, Actor][] = [['checked_in', labS], ['sample_collected', labS], ['processing', labS], ['report_ready', labS]];

  const made: Awaited<ReturnType<typeof book>>[] = [];
  const push = async (p: Promise<Awaited<ReturnType<typeof book>>>) => { const b = await p; made.push(b); return b; };

  // ---- Last week (settled): completed visits across all three partners ----
  for (let i = 0; i < 6; i++) {
    const dd = lastWeekDay(i);
    await push(book(ctx, { customer: i % 5, providerId: kDocs[i % 7]!.id, mode: 'clinic', date: dd, slot: i, path: await clinicDone(kDocs[i % 7]!.id, desk) }));
    await push(book(ctx, { customer: (i + 2) % 5, providerId: bDocs[i % 5]!.id, mode: 'clinic', date: dd, slot: i + 1, path: await clinicDone(bDocs[i % 5]!.id, bdesk) }));
  }
  await push(book(ctx, { customer: 0, patient: 0, tests: [tests[1]!.id, tests[2]!.id], mode: 'home', date: lastWeekDay(1), slot: 2, path: labHomeDone }));
  await push(book(ctx, { customer: 4, tests: [tests[0]!.id], mode: 'lab_visit', date: lastWeekDay(2), slot: 4, path: labVisitDone }));
  await push(book(ctx, { customer: 1, tests: [tests[5]!.id], mode: 'home', date: lastWeekDay(3), slot: 1, path: labHomeDone }));
  await push(book(ctx, { customer: 2, providerId: bDocs[0]!.id, mode: 'video', date: lastWeekDay(4), slot: 1, path: await videoDone(bDocs[0]!.id) }));
  await push(book(ctx, { customer: 3, providerId: dietB.id, mode: 'video', date: lastWeekDay(2), slot: 0, path: [['in_call', bdiet], ['completed', bdiet]] }));
  await push(book(ctx, { customer: 0, providerId: kDocs[1]!.id, mode: 'clinic', date: lastWeekDay(0), slot: 3, path: [['cancelled_by_patient', act(ctx.customers[0]!.user as any), 'Travelling']] }));
  await push(book(ctx, { customer: 1, providerId: kDocs[2]!.id, mode: 'clinic', date: lastWeekDay(1), slot: 6, path: [['no_show', desk, 'did not arrive']] }));
  await push(book(ctx, { customer: 4, providerId: kDocs[0]!.id, mode: 'clinic', date: lastWeekDay(5), slot: 2, payMode: 'at_clinic', path: await clinicDone(kDocs[0]!.id, desk) }));

  // ---- This week, before today ----
  const thisWeek1 = istDate(new Date(prevWeek.to.getTime() + 3_600_000));
  if (thisWeek1 < today) {
    await push(book(ctx, { customer: 3, patient: 0, providerId: bDocs[3]!.id, mode: 'clinic', date: thisWeek1, slot: 2, path: await clinicDone(bDocs[3]!.id, bdesk) }));
    await push(book(ctx, { customer: 0, providerId: kDocs[0]!.id, mode: 'video', date: thisWeek1, slot: 0, path: await videoDone(kDocs[0]!.id) }));
    await push(book(ctx, { customer: 2, providerId: dietK.id, mode: 'video', date: thisWeek1, slot: 1, path: [['in_call', kdiet], ['completed', kdiet]] }));
    await push(book(ctx, { customer: 1, tests: [tests[3]!.id, tests[10]!.id], mode: 'home', date: thisWeek1, slot: 3, path: [['collector_assigned', labS], ['collector_on_way', coll], ['sample_collected', coll], ['sample_rejected', labS, 'Haemolysed sample']] }));
    await push(book(ctx, { customer: 4, providerId: kDocs[3]!.id, mode: 'clinic', date: thisWeek1, slot: 5, path: [['cancelled_by_clinic', kadmin, 'Doctor called into surgery']] }));
    await push(book(ctx, { customer: 2, providerId: bDocs[1]!.id, mode: 'video', date: thisWeek1, slot: 2, path: [['waiting_room', act(ctx.customers[2]!.user as any)], ['cancelled_by_clinic', SYS, 'Doctor did not join within 15 minutes']] }));
  }

  // ---- Today: live states ----
  const kdocToday = kDocs[0]!.id; // has a Sunday schedule too
  await push(book(ctx, { customer: 0, providerId: kdocToday, mode: 'clinic', date: today, slot: 0, path: [['checked_in', desk], ['with_doctor', kdoc]], leadHours: 30 }));
  await push(book(ctx, { customer: 1, providerId: kdocToday, mode: 'clinic', date: today, slot: 1, path: [['checked_in', desk]], leadHours: 30 }));
  await push(book(ctx, { customer: 4, patient: 0, providerId: kdocToday, mode: 'clinic', date: today, slot: 2, payMode: 'at_clinic', path: [['checked_in', desk]], leadHours: 30 }));
  await push(book(ctx, { customer: 3, providerId: kdocToday, mode: 'clinic', date: today, slot: 4, leadHours: 30 }));
  await push(book(ctx, { customer: 0, patient: 1, providerId: kdocToday, mode: 'video', date: today, slot: 0, path: [['waiting_room', act(ctx.customers[0]!.user as any)]], leadHours: 30 }));
  await push(book(ctx, { customer: 2, providerId: kdocToday, mode: 'video', date: today, slot: 1, path: [['in_call', kdoc]], leadHours: 30 }));
  await push(book(ctx, { customer: 2, providerId: bDocs[0]!.id, mode: 'clinic', date: today, slot: 0, path: [['checked_in', bdesk]], leadHours: 30 }));
  await push(book(ctx, { customer: 1, tests: [tests[6]!.id], mode: 'home', date: today, slot: 1, path: [['collector_assigned', labS], ['collector_on_way', coll]], leadHours: 30 }));
  await push(book(ctx, { customer: 0, tests: [tests[0]!.id, tests[13]!.id], mode: 'home', date: today, slot: 3, path: [['collector_assigned', labS]], leadHours: 30 }));
  await push(book(ctx, { customer: 4, patient: 0, tests: [tests[11]!.id], mode: 'home', date: today, slot: 2, path: [['collector_assigned', labS], ['collector_on_way', coll], ['collector_arrived', coll]], leadHours: 30 }));
  await push(book(ctx, { customer: 4, tests: [tests[8]!.id], mode: 'lab_visit', date: today, slot: 2, path: [['checked_in', labS], ['sample_collected', labS]], leadHours: 30 }));
  await push(book(ctx, { customer: 3, tests: [tests[23]!.id], mode: 'lab_visit', date: today, slot: 0, path: [['checked_in', labS], ['sample_collected', labS], ['processing', labS]], leadHours: 30 }));
  await push(book(ctx, { customer: 2, providerId: bDocs[2]!.id, mode: 'clinic', date: today, slot: 3, pay: 'none', justNow: true }).catch(() => made[0]!));

  // ---- Upcoming ----
  for (let i = 1; i <= 6; i++) {
    const dd = monSatDate(i);
    await push(book(ctx, { customer: i % 5, providerId: kDocs[i % 7]!.id, mode: 'clinic', date: dd, slot: i + 2, leadHours: 24 }));
    await push(book(ctx, { customer: (i + 1) % 5, providerId: bDocs[i % 5]!.id, mode: i % 2 ? 'clinic' : 'clinic', date: dd, slot: i, payMode: i % 3 === 0 ? 'at_clinic' : 'online', leadHours: 24 }));
  }
  await push(book(ctx, { customer: 0, providerId: kDocs[1]!.id, mode: 'video', date: monSatDate(2), slot: 2, leadHours: 24 }));
  await push(book(ctx, { customer: 3, providerId: dietB.id, mode: 'video', date: monSatDate(3), slot: 1, leadHours: 24 }));
  await push(book(ctx, { customer: 1, providerId: dietK.id, mode: 'clinic', date: monSatDate(2), slot: 0, leadHours: 24 }));
  await push(book(ctx, { customer: 4, tests: [tests[24]!.id], mode: 'home', date: monSatDate(1), slot: 0, leadHours: 24 }));
  await push(book(ctx, { customer: 2, tests: [tests[2]!.id], mode: 'lab_visit', date: monSatDate(4), slot: 3, leadHours: 24 }));
  await push(book(ctx, { customer: 1, providerId: kDocs[4]!.id, mode: 'clinic', date: monSatDate(3), slot: 1, leadHours: 24, pay: 'failed' }));
  await push(book(ctx, { customer: 3, providerId: bDocs[3]!.id, mode: 'clinic', date: monSatDate(5), slot: 2, leadHours: 24, path: [['cancelled_by_patient', act(ctx.customers[3]!.user as any), 'Feeling better']] }));
  // Rescheduled: book, then move it a day later (old booking closes as `rescheduled`).
  const toMove = await book(ctx, { customer: 2, providerId: bDocs[1]!.id, mode: 'video', date: monSatDate(2), slot: 3, leadHours: 24 });
  const newSlot = (await providerSlots(bDocs[1]!.id, monSatDate(3), 'video', { fresh: true })).find((s) => s.available)!;
  made.push(await reschedule(act(ctx.customers[2]!.user as any), toMove.id, newSlot.startsAt));
  // One still waiting for payment (just created).
  made.push(await book(ctx, { customer: 0, providerId: kDocs[5]!.id, mode: 'clinic', date: monSatDate(4), slot: 4, pay: 'none', justNow: true }));

  // ---- Clinical records for completed bookings ----
  const completed = await prisma.booking.findMany({ where: { status: { in: ['completed', 'report_ready'] } }, include: { provider: true, patient: true } });
  let rxN = 0;
  for (const b of completed) {
    if (b.type === 'doctor' && b.provider) {
      const key = `prescriptions/${b.hospitalId}/${b.id}.pdf`;
      const meds = [{ name: 'Paracetamol 650 mg', dose: '1 tablet', frequency: 'Twice a day after food', days: 3 }, { name: 'Cetirizine 10 mg', dose: '1 tablet', frequency: 'At night', days: 5 }];
      await d.storage.put(key, textPdf(`Prescription - ${b.provider.name}`, [`Patient: ${b.patient.name}`, `Booking ${b.code}`, ...meds.map((m) => `${m.name}: ${m.dose}, ${m.frequency}, ${m.days} days`)]), 'application/pdf');
      await prisma.prescription.create({ data: { bookingId: b.id, providerId: b.provider.id, patientId: b.patientId, diagnosis: ['Viral fever', 'Allergic rhinitis', 'Acute pharyngitis', 'Seasonal allergy'][rxN % 4]!, medicines: meds, advice: 'Drink plenty of fluids and rest.', tests: rxN % 3 === 0 ? ['CBC'] : [], followUpInDays: rxN % 2 === 0 ? 7 : null, pdfKey: key, signedAt: b.endsAt } });
      rxN++;
    }
    if (b.type === 'diet' && b.provider) {
      const vids = await prisma.dietVideo.findMany({ where: { published: true }, take: 3 });
      const key = `diet-plans/${b.hospitalId}/${b.id}.pdf`;
      await d.storage.put(key, textPdf(`Diet plan for ${b.patient.name}`, ['Breakfast: ragi dosa', 'Lunch: red rice, thoran, fish curry', 'Dinner: chapati, dal']), 'application/pdf');
      await prisma.dietPlan.create({ data: { bookingId: b.id, providerId: b.provider.id, patientId: b.patientId, goals: 'Lower HbA1c and lose 4 kg in 3 months', pdfKey: key, videoIds: vids.map((v) => v.id),
        weekPlan: { Monday: [{ meal: 'Breakfast', items: ['Ragi dosa', 'Sambar'] }, { meal: 'Lunch', items: ['Red rice (1 cup)', 'Cabbage thoran', 'Fish curry'] }, { meal: 'Dinner', items: ['2 chapati', 'Moong dal'] }] } } });
    }
    if (b.type === 'lab') {
      const key = `lab_report/${b.hospitalId}/${b.id}.pdf`;
      await d.storage.put(key, textPdf('Malabar Diagnostics - Lab report', [`Patient: ${b.patient.name}`, `Booking ${b.code}`, 'All values within reference range except where flagged.']), 'application/pdf');
      await prisma.labReport.update({ where: { bookingId: b.id }, data: { fileKey: key, summary: { inRange: 9, flagged: 1, flaggedTests: ['LDL cholesterol'] } } });
    }
  }
  for (const [i, b] of completed.filter((x) => x.providerId).slice(0, 8).entries()) {
    await prisma.review.create({ data: { bookingId: b.id, rating: [5, 4, 5, 3, 5, 4, 5, 5][i]!, text: ['Very patient and explained everything clearly.', 'Short wait, good consult.', 'Excellent doctor.', 'Doctor was good but the wait was long.', 'Kind and thorough.', 'Helpful advice.', 'Highly recommend.', 'Great video call experience.'][i] } });
    const agg = await prisma.review.aggregate({ where: { booking: { providerId: b.providerId } }, _avg: { rating: true }, _count: true });
    await prisma.provider.update({ where: { id: b.providerId! }, data: { ratingAvg: Math.round((agg._avg.rating ?? 0) * 10) / 10, ratingCount: agg._count } });
  }

  // ---- Support threads ----
  const c0 = ctx.customers[0]!.user;
  await prisma.supportThread.create({ data: { userId: c0.id, subject: 'Refund for cancelled visit', status: 'resolved', messages: { create: [{ from: 'user', body: 'When will I get the refund for my cancelled booking?' }, { from: 'bot', body: 'Your refund has been processed and should reach your account in 5–7 working days.' }] } } });
  await prisma.supportThread.create({ data: { userId: ctx.customers[1]!.user.id, subject: 'Collector was late', status: 'waiting_human', priority: 1, messages: { create: [{ from: 'user', body: 'The sample collector came 45 minutes late. I want to talk to a person.' }, { from: 'bot', body: 'I am connecting you to our support team.' }, { from: 'system', body: 'Handed to a person: customer asked for a person' }] } } });

  // ---- Settlements for last week: Kochi paid, lab approved, Bengaluru draft ----
  const sts = await runSettlements(prevWeek);
  for (const s of sts) {
    if (s.hospitalId === ctx.kochi.id) { await approveSettlement(s.id, act(uh.finance as any)); await paySettlement(s.id); }
    if (s.hospitalId === ctx.lab.id) await approveSettlement(s.id, act(uh.finance as any));
  }
  await prisma.outbox.updateMany({ where: { status: 'pending' }, data: { status: 'sent', sentAt: new Date() } });

  const counts = await prisma.booking.groupBy({ by: ['status'], _count: { _all: true } });
  const total = counts.reduce((s, c) => s + c._count._all, 0);
  console.log(`\nSeeded ${total} bookings in ${((Date.now() - t0) / 1000).toFixed(1)}s:`);
  console.log(counts.map((c) => `  ${c.status.padEnd(22)} ${c._count._all}`).join('\n'));
  console.log(`Settlements for ${istDate(prevWeek.from)}..${istDate(new Date(prevWeek.to.getTime() - 1))}: ${sts.length}`);
  console.log('\nDemo logins (OTP_MODE=test, code 123456) — POST /v1/auth/otp/send {target, channel:"whatsapp"}:');
  const rows: [string, string, string][] = [
    ['customer', '+919876500001', 'Ravi Kumar (Kochi, with mother + daughter)'],
    ['customer', '+919876500003', 'Arjun Iyer (Bengaluru)'],
    ['hospital_admin', '+919100000001', 'Periyar Health Hospital, Kochi'],
    ['front_desk', '+919100000002', 'Periyar Health Hospital, Kochi'],
    ['doctor', '+919100000003', 'Dr. Anjali Menon, Periyar Health'],
    ['dietitian', '+919100000004', 'Sreeja Mohan, Periyar Health'],
    ['hospital_admin', '+919200000001', 'Jayanagar Family Clinic, Bengaluru'],
    ['lab_staff', '+919300000002', 'Malabar Diagnostics, Kochi'],
    ['collector', '+919300000003', 'Biju Joseph, Malabar Diagnostics'],
    ['uh_ops', '+919000000002', 'ops@urbanhealth.in'],
    ['uh_support', '+919000000003', 'support@urbanhealth.in'],
    ['uh_finance', '+919000000004', 'finance@urbanhealth.in'],
    ['uh_super', '+919000000001', 'super@urbanhealth.in'],
  ];
  for (const r of rows) console.log(`  ${r[0].padEnd(15)} ${r[1]}  ${r[2]}`);
  console.log('\nNote: the 20 diet videos use PLACEHOLDxx YouTube ids (not real videos). Replace them in /admin/diet/videos.');
}

/**
 * `npm run seed -- --today [--now=ISO]`: ADDITIVE (no wipe). Adds actionable work for later today for every role,
 * relative to "now": --now, else SEED_NOW, else the API's test clock (SEED_API_URL, default http://localhost:4000), else
 * the real time. If today's hours are already over, today's schedule / lab hours are extended so slots exist.
 */
async function resolveNow(): Promise<Date> {
  const arg = process.argv.find((a) => a.startsWith('--now='))?.slice(6) ?? process.env.SEED_NOW;
  if (arg) { const t = new Date(arg); if (!Number.isNaN(t.getTime())) return t; throw new Error(`Bad --now ${arg}`); }
  try {
    const r = await fetch(`${process.env.SEED_API_URL ?? 'http://localhost:4000'}/v1/test/clock`, { signal: AbortSignal.timeout(1500) });
    if (r.ok) { const j = (await r.json()) as { now?: string }; if (j.now) return new Date(j.now); }
  } catch { /* API not running or not in test mode */ }
  return new Date();
}

async function todayMain() {
  const now = await resolveNow();
  const realOffset = now.getTime() - Date.now();
  const at = (ms: number) => { clock.set(new Date(Date.now() + realOffset + ms)); };
  at(0);
  const today = istDate(now);
  const wd = istWeekday(today);
  const user = async (phone: string) => {
    const u = await prisma.user.findUnique({ where: { phone } });
    if (!u) throw new Error(`Base seed missing (${phone}). Run \`npm run seed\` first, then \`npm run seed -- --today\`.`);
    return u;
  };
  const [kDoc, kDiet, bDoc, labS, coll, c0, c1, c2, c3, c4] = await Promise.all(['+919100000003', '+919100000004', '+919200000003', '+919300000002', '+919300000003', '+919876500001', '+919876500002', '+919876500003', '+919876500004', '+919876500005'].map(user));
  const provOf = async (u: { id: string }) => prisma.provider.findUniqueOrThrow({ where: { userId: u.id } });
  const [pK, pD, pB] = await Promise.all([provOf(kDoc), provOf(kDiet), provOf(bDoc)]);
  const self = async (u: { id: string }) => prisma.patient.findFirstOrThrow({ where: { ownerUserId: u.id, relation: 'self', deletedAt: null } });
  const addr = async (u: { id: string }) => prisma.address.findFirstOrThrow({ where: { userId: u.id, deletedAt: null } });
  const lab = await prisma.hospital.findUniqueOrThrow({ where: { slug: 'malabar-diagnostics-kochi' }, include: { branches: true } });
  const tests = await prisma.labTest.findMany({ where: { hospitalId: lab.id, homeCollection: true }, orderBy: { name: 'asc' }, take: 6 });
  const startMin = (() => { const ist = new Date(now.getTime() + 330 * 60_000); return Math.min(ist.getUTCHours() * 60 + ist.getUTCMinutes() + 30, 23 * 60); })();
  const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const notes: string[] = [];

  // Make sure each provider/mode has free slots later today; otherwise add today's extended hours.
  const freeLater = async (providerId: string, mode: 'clinic' | 'video', need: number) => {
    const free = (await providerSlots(providerId, today, mode, { fresh: true })).filter((s) => s.available && new Date(s.startsAt) > new Date(now.getTime() + 15 * 60_000));
    if (free.length >= need) return free;
    const existing = await prisma.schedule.findMany({ where: { providerId, weekday: wd } });
    const latestEnd = Math.max(0, ...existing.map((x) => Number(x.end.slice(0, 2)) * 60 + Number(x.end.slice(3))));
    const startAt = Math.max(Math.ceil(startMin / 15) * 15, latestEnd);
    const end = Math.min(startAt + 180, 23 * 60 + 45);
    if (end - startAt < 15) { notes.push(`no time left today for provider ${providerId} (${mode})`); return free; }
    await prisma.schedule.create({ data: { providerId, weekday: wd, start: hhmm(startAt), end: hhmm(end), mode, slotMinutes: 15, perSlot: 1, branchId: mode === 'clinic' ? (await prisma.branch.findFirst({ where: { hospital: { providers: { some: { id: providerId } } } } }))?.id ?? null : null } });
    await invalidateSlots({ providerId });
    notes.push(`extended ${mode} hours today for provider ${providerId}`);
    return (await providerSlots(providerId, today, mode, { fresh: true })).filter((s) => s.available && new Date(s.startsAt) > new Date(now.getTime() + 15 * 60_000));
  };
  const labFreeLater = async (mode: 'home' | 'lab_visit', need: number) => {
    let free = (await labSlots(lab.id, today, mode, { fresh: true })).filter((s) => s.available && new Date(s.startsAt) > new Date(now.getTime() + 15 * 60_000));
    if (free.length >= need) return free;
    const br = await prisma.branch.findUniqueOrThrow({ where: { id: lab.branches[0]!.id } });
    const oh = { ...((br.openHours ?? {}) as Record<string, [string, string][]>) };
    const cur = oh[String(wd)] ?? [];
    const latestEnd = Math.max(0, ...cur.map(([, e]) => Number(e.slice(0, 2)) * 60 + Number(e.slice(3))));
    const startAt = Math.max(Math.ceil(startMin / 30) * 30, latestEnd);
    const end = Math.min(startAt + 240, 23 * 60 + 30);
    if (end - startAt < 30) { notes.push('no lab time left today'); return free; }
    oh[String(wd)] = [...cur, [hhmm(startAt), hhmm(end)]];
    await prisma.branch.update({ where: { id: br.id }, data: { openHours: oh } });
    await invalidateSlots({ hospitalId: lab.id });
    notes.push('extended lab hours today');
    free = (await labSlots(lab.id, today, mode, { fresh: true })).filter((s) => s.available && new Date(s.startsAt) > new Date(now.getTime() + 15 * 60_000));
    return free;
  };

  const made: { code: string; what: string; status: string; startsAt: Date }[] = [];
  const create = async (cust: { id: string }, body: Parameters<typeof createBooking>[2], pay: boolean) => {
    // Book "earlier": 30 min before now, or 2 h before the slot if the slot is already past (in-progress work).
    at(Math.min(-30 * 60_000, new Date(body.startsAt).getTime() - (Date.now() + realOffset) - 2 * 3_600_000));
    const { booking } = await createBooking(act(cust as any), cust.id, body);
    await prisma.booking.update({ where: { id: booking.id }, data: { createdAt: clock.now() } });
    if (pay && booking.status === 'pending_payment') {
      const p = await prisma.payment.findFirstOrThrow({ where: { bookingId: booking.id } });
      clock.set(new Date(clock.now().getTime() + 60_000));
      await onPaymentCaptured({ orderId: p.orderId, paymentId: `pay_today_${booking.code}`, amountPaise: p.amountPaise, method: 'upi' });
    }
    return prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
  };
  const walk = async (id: string, steps: [BookingStatus, Actor][], patch: Record<string, unknown> = {}) => {
    let t = -20 * 60_000;
    for (const [to, a] of steps) {
      at(t); t += 3 * 60_000;
      await withTx((tx, fx) => transition(tx, fx, id, to, a, { patch: { ...(to === 'collector_assigned' ? { collectorUserId: coll.id, collectorEtaMin: 20 } : {}), ...patch } as any }));
    }
  };
  const note = (b: { code: string; status: string; startsAt: Date }, what: string) => made.push({ code: b.code, what, status: b.status, startsAt: b.startsAt });
  /** Any slot today with room (past ones too), for work that is already in progress. */
  const labAnyToday = async (mode: 'home' | 'lab_visit') => {
    const later = (await labSlots(lab.id, today, mode, { fresh: true })).filter((x) => x.available && new Date(x.startsAt) > new Date(now.getTime() + 15 * 60_000));
    if (later.length) return later;
    return (await labSlots(lab.id, today, mode, { fresh: true })).filter((x) => x.booked < x.capacity && new Date(x.startsAt) <= now).reverse();
  };
  /** Run a step; a step that cannot find a slot this late is skipped with a note instead of aborting. */
  const tryStep = async (what: string, fn: () => Promise<unknown>) => {
    try { await fn(); } catch (e) { notes.push(`skipped "${what}": ${(e as Error).message}`); }
  };
  const pick = <T,>(xs: T[], i: number) => { const x = xs[i]; if (!x) throw new Error('no free slot left today'); return x; };

  // Clinic visits (Kochi doctor login, Kochi desk) + one at Bengaluru.
  const kClinic = await freeLater(pK.id, 'clinic', 2);
  await tryStep('Kochi clinic visit (online)', async () => note(await create(c0, { type: 'doctor', mode: 'clinic', providerId: pK.id, patientId: (await self(c0)).id, startsAt: pick(kClinic, 0).startsAt, payMode: 'online' }, true), 'clinic visit, paid online (Kochi desk: check in)'));
  await tryStep('Kochi clinic visit (pay at clinic)', async () => note(await create(c1, { type: 'doctor', mode: 'clinic', providerId: pK.id, patientId: (await self(c1)).id, startsAt: pick(kClinic, 1).startsAt, payMode: 'at_clinic' }, false), 'clinic visit, pay at clinic (Kochi desk: collect + check in)'));
  const bClinic = await freeLater(pB.id, 'clinic', 1);
  await tryStep('Bengaluru clinic visit', async () => note(await create(c2, { type: 'doctor', mode: 'clinic', providerId: pB.id, patientId: (await self(c2)).id, startsAt: pick(bClinic, 0).startsAt, payMode: 'online' }, true), 'clinic visit (Bengaluru desk)'));
  // Video consult with the Kochi doctor, and a dietitian video call.
  const kVideo = await freeLater(pK.id, 'video', 1);
  await tryStep('video consult', async () => note(await create(c3, { type: 'doctor', mode: 'video', providerId: pK.id, patientId: (await self(c3)).id, startsAt: pick(kVideo, 0).startsAt, payMode: 'online' }, true), 'video consult (doctor: start call)'));
  const dVideo = await freeLater(pD.id, 'video', 1);
  await tryStep('dietitian video call', async () => note(await create(c4, { type: 'diet', mode: 'video', providerId: pD.id, patientId: (await self(c4)).id, startsAt: pick(dVideo, 0).startsAt, payMode: 'online' }, true), 'dietitian video call'));
  // Lab: two home collections awaiting assignment, one collector on the way, one sample to process.
  const home = await labFreeLater('home', 3);
  // Home slots hold 2 each: spread over distinct times so capacity is never exceeded by this run.
  await tryStep('home collection 1', async () => note(await create(c0, { type: 'lab', mode: 'home', labTestIds: [tests[0]!.id], patientId: (await self(c0)).id, addressId: (await addr(c0)).id, startsAt: pick(home, 0).startsAt, payMode: 'online' }, true), 'home collection, awaiting collector (lab: assign)'));
  await tryStep('home collection 2', async () => note(await create(c1, { type: 'lab', mode: 'home', labTestIds: [tests[1]!.id, tests[2]!.id], patientId: (await self(c1)).id, addressId: (await addr(c1)).id, startsAt: pick(home, 1).startsAt, payMode: 'online' }, true), 'home collection, awaiting collector (lab: assign)'));
  await tryStep('collector on the way', async () => {
    const slots = home.length > 2 ? home.slice(2) : await labAnyToday('home');
    const onWay = await create(c4, { type: 'lab', mode: 'home', labTestIds: [tests[3]!.id], patientId: (await self(c4)).id, addressId: (await addr(c4)).id, startsAt: pick(slots, 0).startsAt, payMode: 'online' }, true);
    await walk(onWay.id, [['collector_assigned', act(labS as any)], ['collector_on_way', act(coll as any)]]);
    note(await prisma.booking.findUniqueOrThrow({ where: { id: onWay.id } }), 'collector on the way (collector: arrived / collected)');
  });
  const visit = await labFreeLater('lab_visit', 1);
  await tryStep('sample to process', async () => {
    const slots = visit.length ? visit : await labAnyToday('lab_visit');
    const toProcess = await create(c2, { type: 'lab', mode: 'lab_visit', labTestIds: [tests[4]!.id], patientId: (await self(c2)).id, startsAt: pick(slots, 0).startsAt, payMode: 'online' }, true);
    await walk(toProcess.id, [['checked_in', act(labS as any)], ['sample_collected', act(labS as any)]]);
    note(await prisma.booking.findUniqueOrThrow({ where: { id: toProcess.id } }), 'sample collected (lab: processing → upload report)');
  });
  clock.reset();

  console.log(`\nAdded work for today (${today}, now ${now.toISOString()}):`);
  for (const m of made) console.log(`  ${m.code.padEnd(7)} ${m.status.padEnd(18)} ${istTimeLabel(m.startsAt).padStart(8)}  ${m.what}`);
  for (const n of notes) console.log(`  note: ${n}`);
}

(process.argv.includes('--today') ? todayMain() : main())
  .then(async () => { await prisma.$disconnect(); await d.cache.close(); process.exit(0); })
  .catch(async (e) => { console.error(e); clock.reset(); await prisma.$disconnect(); await d.cache.close(); process.exit(1); });
