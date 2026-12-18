// Realistic seed data for the in-memory mock backend (Kochi and Bengaluru), shaped like CONTRACT §4.
import type { BookingMode, BookingStatus, BookingType } from '@uh/shared';
import type { Address, AppNotification, Branch, DietPreference, DietVideo, Gender, HospitalSummary, LabTest, Medicine, Patient, Specialty } from '../types';

export type MockHospital = HospitalSummary & { commissionBps: number; lat: number; lng: number; branch: Branch };
export type MockSchedule = { weekdays: number[]; start: string; end: string; mode: 'clinic' | 'video'; slotMinutes: number };
export type MockProvider = {
  id: string; kind: 'doctor' | 'dietitian'; hospitalId: string; name: string; qualification: string; registrationNo: string;
  experienceYears: number; gender: Gender; languages: string[]; specialtyIds: string[]; about: string;
  clinicFeePaise: number | null; videoFeePaise: number | null; freeFollowUpDays: number; ratingAvg: number; ratingCount: number;
  status: 'active' | 'on_leave' | 'inactive'; schedules: MockSchedule[];
};
export type MockUser = {
  id: string; phone: string | null; email: string | null; name: string | null; gender: Gender | null; dob: string | null; city: string | null;
  createdAt: string; deletedAt?: string | null;
};
export type MockBooking = {
  id: string; code: string; type: BookingType; mode: BookingMode; status: BookingStatus; customerId: string; patientId: string;
  hospitalId: string; providerId: string | null; labTestIds: string[]; startsAt: string; endsAt: string; addressId: string | null;
  payMode: 'online' | 'at_clinic'; feePaise: number; platformFeePaise: number; discountPaise: number; totalPaise: number;
  notes: string | null; cancelReason: string | null; cancelledBy: string | null; followUpOfId: string | null;
  rescheduledFromId: string | null; rescheduledToId: string | null; rescheduleCount: number;
  tokenNo: number | null; videoRoomId: string | null; collectorName: string | null; collectorPhone: string | null; collectorEtaMin: number | null;
  createdAt: string; reviewed: boolean;
};
export type MockEvent = { id: string; bookingId: string; from: BookingStatus | null; to: BookingStatus; actorRole: string; reason: string | null; at: string };
export type MockPayment = { id: string; bookingId: string; orderId: string; paymentId: string | null; status: 'created' | 'authorized' | 'captured' | 'failed' | 'refunded' | 'partially_refunded'; amountPaise: number; method: string | null; capturedAt: string | null };
export type MockRefund = { id: string; paymentId: string; bookingId: string; amountPaise: number; reason: string; status: 'pending' | 'processed' | 'failed'; utr: string | null; createdAt: string };
export type MockPrescription = { id: string; bookingId: string; diagnosis: string; medicines: Medicine[]; advice: string; tests: string[]; followUpInDays: number | null; signedAt: string };
export type MockLabReport = { id: string; bookingId: string; patientId: string; status: 'processing' | 'ready'; summary: { inRange: number; flagged: number; total: number } | null; releasedAt: string | null; sharedWith: string[] };

export const specialties: Specialty[] = [
  { id: 'sp_gp', name: 'General physician', slug: 'general', icon: 'stethoscope' },
  { id: 'sp_dm', name: 'Diabetes', slug: 'diabetes', icon: 'drop' },
  { id: 'sp_heart', name: 'Heart', slug: 'heart', icon: 'heart' },
  { id: 'sp_skin', name: 'Skin', slug: 'skin', icon: 'skin' },
  { id: 'sp_kids', name: 'Kids', slug: 'kids', icon: 'kids' },
  { id: 'sp_women', name: "Women's health", slug: 'womens-health', icon: 'women' },
  { id: 'sp_ortho', name: 'Bones and joints', slug: 'bones-joints', icon: 'bone' },
  { id: 'sp_ent', name: 'Ear, nose, throat', slug: 'ent', icon: 'ear' },
  { id: 'sp_diet', name: 'Dietitian', slug: 'dietitian', icon: 'leaf' },
];

const branch = (id: string, name: string, line1: string, area: string, city: string, pincode: string, lat: number, lng: number, phone: string): Branch =>
  ({ id, name, line1, area, city, pincode, lat, lng, phone });

export const hospitals: MockHospital[] = [
  { id: 'h_periyar', name: 'Periyar Health Hospital', area: 'Edappally', city: 'Kochi', type: 'hospital', distanceKm: 2.1, doctorCount: 24, hasLab: true, commissionBps: 1000, lat: 10.0261, lng: 76.3086,
    branch: branch('br_periyar', 'Main campus', 'NH 66, near Lulu Junction', 'Edappally', 'Kochi', '682024', 10.0261, 76.3086, '+91 484 400 1100') },
  { id: 'h_malabar', name: 'Malabar Family Clinic', area: 'Kadavanthra', city: 'Kochi', type: 'clinic', distanceKm: 3.4, doctorCount: 6, hasLab: false, commissionBps: 1000, lat: 9.9667, lng: 76.2999,
    branch: branch('br_malabar', 'Kadavanthra', '14/220 Sahodaran Ayyappan Road', 'Kadavanthra', 'Kochi', '682020', 9.9667, 76.2999, '+91 484 220 3344') },
  { id: 'h_indira', name: 'Indiranagar Care Hospital', area: 'Indiranagar', city: 'Bengaluru', type: 'hospital', distanceKm: 4.8, doctorCount: 31, hasLab: true, commissionBps: 1000, lat: 12.9719, lng: 77.6412,
    branch: branch('br_indira', 'Indiranagar', '100 Feet Road, HAL 2nd Stage', 'Indiranagar', 'Bengaluru', '560038', 12.9719, 77.6412, '+91 80 4110 2200') },
  { id: 'h_cochinlab', name: 'Cochin Diagnostics', area: 'Palarivattom', city: 'Kochi', type: 'lab', distanceKm: 1.6, doctorCount: 0, hasLab: true, commissionBps: 1000, lat: 10.0035, lng: 76.3066,
    branch: branch('br_cochinlab', 'Palarivattom', 'Civil Line Road, opp. Metro Pillar 520', 'Palarivattom', 'Kochi', '682025', 10.0035, 76.3066, '+91 484 233 9900') },
  { id: 'h_nourish', name: 'NourishWell Diet Centre', area: 'Panampilly Nagar', city: 'Kochi', type: 'diet_center', distanceKm: 3.0, doctorCount: 2, hasLab: false, commissionBps: 1000, lat: 9.9580, lng: 76.2950,
    branch: branch('br_nourish', 'Panampilly Nagar', '2nd Avenue, Panampilly Nagar', 'Panampilly Nagar', 'Kochi', '682036', 9.958, 76.295, '+91 484 299 1010') },
];

const WEEK = [1, 2, 3, 4, 5, 6];
const clinicAM: MockSchedule = { weekdays: WEEK, start: '09:30', end: '12:30', mode: 'clinic', slotMinutes: 30 };
const clinicPM: MockSchedule = { weekdays: WEEK, start: '17:00', end: '19:00', mode: 'clinic', slotMinutes: 30 };
const videoAft: MockSchedule = { weekdays: [0, ...WEEK], start: '14:00', end: '16:00', mode: 'video', slotMinutes: 15 };
const videoEve: MockSchedule = { weekdays: [0, ...WEEK], start: '19:00', end: '21:00', mode: 'video', slotMinutes: 15 };
const dietVideo: MockSchedule = { weekdays: [0, ...WEEK], start: '10:00', end: '20:00', mode: 'video', slotMinutes: 30 };

const doc = (p: Partial<MockProvider> & Pick<MockProvider, 'id' | 'name' | 'hospitalId' | 'qualification' | 'experienceYears' | 'gender' | 'languages' | 'specialtyIds'>): MockProvider => ({
  kind: 'doctor', registrationNo: `TCMC ${40000 + p.experienceYears * 731}`, about: '', clinicFeePaise: 50000, videoFeePaise: 40000, freeFollowUpDays: 7,
  ratingAvg: 4.6, ratingCount: 120, status: 'active', schedules: [clinicAM, clinicPM, videoAft], ...p,
});

export const providers: MockProvider[] = [
  doc({ id: 'pr_anil', name: 'Dr. Anil Kurian', hospitalId: 'h_periyar', qualification: 'MBBS, MD', experienceYears: 12, gender: 'male', languages: ['Malayalam', 'English', 'Tamil'], specialtyIds: ['sp_gp'], ratingAvg: 4.8, ratingCount: 412,
    about: 'Family physician for fevers, infections, BP and sugar check-ups. Believes in fewer, well-chosen medicines.' }),
  doc({ id: 'pr_meera', name: 'Dr. Meera Nair', hospitalId: 'h_malabar', qualification: 'MBBS', experienceYears: 7, gender: 'female', languages: ['Malayalam', 'Hindi', 'English'], specialtyIds: ['sp_gp'], clinicFeePaise: null, videoFeePaise: 30000,
    schedules: [{ ...videoAft, start: '08:00', end: '23:00' }], ratingAvg: 4.7, ratingCount: 198, about: 'Quick video consults for common illnesses, follow-ups and prescription renewals.' }),
  doc({ id: 'pr_thomas', name: 'Dr. Thomas Varghese', hospitalId: 'h_periyar', qualification: 'MBBS, MD, DM (Cardiology)', experienceYears: 18, gender: 'male', languages: ['Malayalam', 'English'], specialtyIds: ['sp_heart'], clinicFeePaise: 90000, videoFeePaise: 70000, ratingAvg: 4.9, ratingCount: 530,
    about: 'Interventional cardiologist. Chest pain, palpitations, high BP and heart failure care.' }),
  doc({ id: 'pr_fathima', name: 'Dr. Fathima Rasheed', hospitalId: 'h_malabar', qualification: 'MBBS, MD (Medicine)', experienceYears: 10, gender: 'female', languages: ['Malayalam', 'English', 'Hindi'], specialtyIds: ['sp_dm', 'sp_gp'], clinicFeePaise: 60000, videoFeePaise: 50000,
    about: 'Diabetes and thyroid care, with plans that fit Kerala food habits.' }),
  doc({ id: 'pr_arjun', name: 'Dr. Arjun Menon', hospitalId: 'h_periyar', qualification: 'MBBS, DCH', experienceYears: 9, gender: 'male', languages: ['Malayalam', 'English'], specialtyIds: ['sp_kids'], clinicFeePaise: 55000, videoFeePaise: 45000, about: 'Child specialist: vaccines, growth, fevers and allergies.' }),
  doc({ id: 'pr_sree', name: 'Dr. Sreelakshmi Pillai', hospitalId: 'h_periyar', qualification: 'MBBS, DGO', experienceYears: 14, gender: 'female', languages: ['Malayalam', 'Tamil', 'English'], specialtyIds: ['sp_women'], clinicFeePaise: 70000, videoFeePaise: 60000, about: 'Gynaecologist for periods, PCOS, pregnancy care and menopause.' }),
  doc({ id: 'pr_anjali', name: 'Dr. Anjali Krishnan', hospitalId: 'h_malabar', qualification: 'MBBS, MD (Paediatrics)', experienceYears: 6, gender: 'female', languages: ['Malayalam', 'English'], specialtyIds: ['sp_kids'], clinicFeePaise: 45000, videoFeePaise: 35000, schedules: [clinicPM, videoEve] }),
  doc({ id: 'pr_rohan', name: 'Dr. Rohan Shetty', hospitalId: 'h_indira', qualification: 'MBBS, MD (Dermatology)', experienceYears: 8, gender: 'male', languages: ['Kannada', 'English', 'Hindi'], specialtyIds: ['sp_skin'], clinicFeePaise: 80000, videoFeePaise: 60000, registrationNo: 'KMC 88213', about: 'Acne, hair fall, eczema and skin allergies.' }),
  doc({ id: 'pr_kavya', name: 'Dr. Kavya Rao', hospitalId: 'h_indira', qualification: 'MBBS, DNB', experienceYears: 9, gender: 'female', languages: ['Kannada', 'Telugu', 'English'], specialtyIds: ['sp_gp'], clinicFeePaise: 50000, videoFeePaise: 40000, registrationNo: 'KMC 77410' }),
  doc({ id: 'pr_prakash', name: 'Dr. Prakash Gowda', hospitalId: 'h_indira', qualification: 'MBBS, MS (Ortho)', experienceYears: 15, gender: 'male', languages: ['Kannada', 'English'], specialtyIds: ['sp_ortho'], clinicFeePaise: 90000, videoFeePaise: null, schedules: [clinicAM, clinicPM], registrationNo: 'KMC 60122', about: 'Knee and back pain, sports injuries and fractures.' }),
  doc({ id: 'pr_deepa', name: 'Dr. Deepa Hegde', hospitalId: 'h_indira', qualification: 'MBBS, MS (ENT)', experienceYears: 11, gender: 'female', languages: ['Kannada', 'Hindi', 'English'], specialtyIds: ['sp_ent'], clinicFeePaise: 70000, videoFeePaise: 50000, registrationNo: 'KMC 70991' }),
  doc({ id: 'pr_vivek', name: 'Dr. Vivek Iyer', hospitalId: 'h_indira', qualification: 'MBBS, MD, DM (Cardiology)', experienceYears: 16, gender: 'male', languages: ['Tamil', 'Kannada', 'English'], specialtyIds: ['sp_heart'], clinicFeePaise: 100000, videoFeePaise: 80000, registrationNo: 'KMC 59003' }),
  {
    ...doc({ id: 'pr_neha', name: 'Neha Thomas', hospitalId: 'h_nourish', qualification: 'MSc Clinical Nutrition, RD', experienceYears: 8, gender: 'female', languages: ['Malayalam', 'English', 'Hindi'], specialtyIds: ['sp_diet'] }),
    kind: 'dietitian', clinicFeePaise: null, videoFeePaise: 40000, schedules: [dietVideo], registrationNo: 'IDA RD-2231', about: 'Diet plans for diabetes, PCOS and weight loss built on Kerala staples.',
  },
  {
    ...doc({ id: 'pr_lakshmi', name: 'Lakshmi Prasad', hospitalId: 'h_indira', qualification: 'MSc Food and Nutrition', experienceYears: 12, gender: 'female', languages: ['Kannada', 'Tamil', 'English'], specialtyIds: ['sp_diet'] }),
    kind: 'dietitian', clinicFeePaise: null, videoFeePaise: 50000, schedules: [dietVideo], registrationNo: 'IDA RD-1190', about: 'Heart-healthy and diabetic diets with millets and local produce.',
  },
];

const lt = (id: string, name: string, code: string, includes: string[], pricePaise: number, fastingHours: number, extra: Partial<LabTest> = {}): LabTest => ({
  id, hospitalId: 'h_cochinlab', labName: 'Cochin Diagnostics', name, code, includes, sampleType: 'Blood', fastingHours, pricePaise, homeCollection: true, tatHours: 24, ...extra,
});
export const labTests: LabTest[] = [
  lt('lt_fbc', 'Full body checkup', 'PKG-FBC', ['CBC', 'Lipid profile', 'LFT', 'KFT', 'Thyroid', 'HbA1c', 'Vitamin D', 'Vitamin B12', 'Iron', 'Urine routine'], 149900, 10, { isPackage: true, tatHours: 24 }),
  lt('lt_dm', 'Diabetes panel', 'PKG-DM', ['Blood sugar fasting', 'Blood sugar PP', 'HbA1c', 'Urine sugar'], 69900, 8, { isPackage: true }),
  lt('lt_thy', 'Thyroid profile', 'PKG-THY', ['T3', 'T4', 'TSH'], 49900, 0, { isPackage: true }),
  lt('lt_heart', 'Heart health package', 'PKG-HRT', ['Lipid profile', 'hs-CRP', 'ECG', 'Blood sugar fasting', 'Homocysteine'], 189900, 12, { isPackage: true, homeCollection: false }),
  lt('lt_cbc', 'Complete blood count (CBC)', 'CBC', ['Haemoglobin', 'WBC', 'Platelets', 'RBC indices'], 29900, 0, { tatHours: 8 }),
  lt('lt_fbs', 'Blood sugar fasting', 'FBS', ['Glucose fasting'], 9900, 8, { tatHours: 6 }),
  lt('lt_hba1c', 'HbA1c', 'HBA1C', ['Glycated haemoglobin'], 39900, 0),
  lt('lt_lipid', 'Lipid profile', 'LIPID', ['Total cholesterol', 'HDL', 'LDL', 'Triglycerides', 'VLDL'], 59900, 12),
  lt('lt_lft', 'Liver function test', 'LFT', ['Bilirubin', 'SGOT', 'SGPT', 'ALP', 'Albumin'], 59900, 0),
  lt('lt_kft', 'Kidney function test', 'KFT', ['Urea', 'Creatinine', 'Uric acid', 'Electrolytes'], 59900, 0),
  lt('lt_vitd', 'Vitamin D (25-OH)', 'VITD', ['25-hydroxy vitamin D'], 89900, 0, { tatHours: 36 }),
  lt('lt_b12', 'Vitamin B12', 'B12', ['Cyanocobalamin'], 79900, 0, { tatHours: 36 }),
  lt('lt_iron', 'Iron studies', 'IRON', ['Serum iron', 'TIBC', 'Ferritin'], 69900, 0),
  lt('lt_crp', 'C-reactive protein', 'CRP', ['CRP quantitative'], 39900, 0, { tatHours: 8 }),
  lt('lt_urine', 'Urine routine', 'URINE', ['Physical', 'Chemical', 'Microscopy'], 19900, 0, { sampleType: 'Urine', tatHours: 8 }),
  lt('lt_dengue', 'Dengue NS1 antigen', 'DENGUE', ['NS1 antigen'], 59900, 0, { tatHours: 8 }),
];

const v = (id: string, title: string, dishName: string, region: string, dietTags: string[], durationSec: number, steps: string[], cookMinutes: number, coversDays = 1): DietVideo =>
  ({ id, title, dishName, region, dietTags, youtubeId: '', durationSec, steps, cookMinutes, coversDays });
// youtubeId is left empty in mock mode: the app then opens a YouTube search for the dish.
export const dietVideos: DietVideo[] = [
  v('dv_prep', 'Sunday meal prep for the week', 'Meal prep', 'Kerala', ['veg', 'manage_sugar'], 360,
    ['Grind and rest the ragi idli batter', 'Cook a pot of sambar base', 'Wash and chop greens for thoran', 'Boil chickpeas for sundal'], 45, 5),
  v('dv_ragi_idli', 'Ragi idli with sambar', 'Ragi idli', 'Tamil Nadu', ['veg', 'manage_sugar', 'stay_healthy'], 240, ['Soak urad dal 4 hours', 'Grind with ragi flour', 'Ferment overnight', 'Steam 12 minutes'], 30),
  v('dv_puttu', 'Wheat puttu and kadala curry', 'Puttu kadala', 'Kerala', ['veg', 'stay_healthy'], 300, ['Moisten wheat flour', 'Layer with coconut', 'Steam 8 minutes', 'Pressure-cook black chana'], 35),
  v('dv_red_rice', 'Kerala red rice with avial', 'Red rice and avial', 'Kerala', ['veg', 'heart_care'], 300, ['Rinse matta rice', 'Cook with extra water and drain', 'Cut vegetables lengthwise', 'Finish with curd and coconut'], 40),
  v('dv_thoran', 'Cabbage thoran', 'Thoran', 'Kerala', ['veg', 'vegan', 'lose_weight'], 180, ['Shred cabbage', 'Temper mustard and curry leaves', 'Add grated coconut', 'Toss on low heat'], 15),
  v('dv_sundal', 'Chickpea sundal and buttermilk', 'Sundal', 'Tamil Nadu', ['veg', 'manage_sugar', 'lose_weight'], 180, ['Boil soaked chickpeas', 'Temper with mustard and chilli', 'Add coconut and lemon'], 15),
  v('dv_millet_dosa', 'Millet dosa with veg kurma', 'Millet dosa', 'Karnataka', ['veg', 'manage_sugar'], 300, ['Soak foxtail millet and dal', 'Grind and ferment', 'Spread thin on hot tawa', 'Simmer kurma'], 30),
  v('dv_ragi_mudde', 'Ragi mudde with soppu saaru', 'Ragi mudde', 'Karnataka', ['veg', 'vegan', 'manage_sugar'], 240, ['Boil water with salt', 'Add ragi flour and stir', 'Shape into balls', 'Cook greens saaru'], 25),
  v('dv_fish_curry', 'Kerala fish curry with less oil', 'Meen curry', 'Kerala', ['nonveg', 'heart_care'], 360, ['Soak kudampuli', 'Saute shallots in 1 tsp oil', 'Add fish and simmer'], 30),
  v('dv_egg_roast', 'Light egg roast', 'Egg roast', 'Kerala', ['egg', 'lose_weight'], 240, ['Boil eggs', 'Slow-cook onions', 'Add spices and eggs'], 25),
  v('dv_oats_upma', 'Vegetable oats upma', 'Oats upma', 'Karnataka', ['veg', 'lose_weight', 'heart_care'], 180, ['Dry roast oats', 'Temper and add vegetables', 'Steam with water'], 15),
  v('dv_moong_salad', 'Sprouted moong salad', 'Moong salad', 'Kerala', ['vegan', 'jain', 'lose_weight'], 150, ['Sprout moong overnight', 'Add cucumber and tomato', 'Lemon and salt'], 10),
];

export const seedUserId = 'u_priya';
export const seedUsers: MockUser[] = [
  { id: seedUserId, phone: '+919876543210', email: 'priya.menon@gmail.com', name: 'Priya Menon', gender: 'female', dob: '1994-03-14', city: 'Kochi', createdAt: '2026-06-02T05:00:00.000Z' },
];
export const seedPatients: (Patient & { ownerUserId: string })[] = [
  { id: 'pt_priya', ownerUserId: seedUserId, name: 'Priya Menon', relation: 'self', gender: 'female', dob: '1994-03-14', bloodGroup: 'B+' },
  { id: 'pt_lakshmi', ownerUserId: seedUserId, name: 'Lakshmi Menon', relation: 'mother', gender: 'female', dob: '1963-07-02', bloodGroup: 'O+' },
];
export const seedAddresses: (Address & { userId: string })[] = [
  { id: 'ad_home', userId: seedUserId, label: 'Home', line1: 'Flat 4B, Skyline Ivy League', line2: 'Thammanam Road', area: 'Vyttila', city: 'Kochi', pincode: '682019', lat: 9.9675, lng: 76.3186 },
  { id: 'ad_parents', userId: seedUserId, label: "Parents' home", line1: 'Sreekrishna, TC 21/88', line2: null, area: 'Kakkanad', city: 'Kochi', pincode: '682030', lat: 10.0159, lng: 76.3419 },
];
export const seedDietPreference: Record<string, DietPreference | null> = { [seedUserId]: null };

export type SeedBookingSpec = {
  id: string; code: string; type: BookingType; mode: BookingMode; status: BookingStatus; patientId: string; providerId?: string; labTestIds?: string[];
  hospitalId: string; startsInMin: number; durationMin: number; payMode?: 'online' | 'at_clinic'; addressId?: string; history: BookingStatus[];
  cancelledBy?: string; cancelReason?: string; collector?: { name: string; phone: string; eta: number }; tokenNo?: number;
};
const D = 24 * 60;
export const seedBookingSpecs: SeedBookingSpec[] = [
  { id: 'bk_4502', code: 'B4502', type: 'doctor', mode: 'clinic', status: 'confirmed', patientId: 'pt_priya', providerId: 'pr_anil', hospitalId: 'h_periyar', startsInMin: D + 120, durationMin: 30, history: ['pending_payment', 'confirmed'], tokenNo: 7 },
  { id: 'bk_l210', code: 'L210', type: 'lab', mode: 'home', status: 'collector_on_way', patientId: 'pt_priya', labTestIds: ['lt_fbc'], hospitalId: 'h_cochinlab', startsInMin: 15, durationMin: 60, addressId: 'ad_home',
    history: ['pending_payment', 'confirmed', 'collector_assigned', 'collector_on_way'], collector: { name: 'Suresh Kumar', phone: '+919847012345', eta: 8 } },
  { id: 'bk_l212', code: 'L212', type: 'lab', mode: 'home', status: 'collector_arrived', patientId: 'pt_lakshmi', labTestIds: ['lt_dm'], hospitalId: 'h_cochinlab', startsInMin: -10, durationMin: 60, addressId: 'ad_parents',
    history: ['pending_payment', 'confirmed', 'collector_assigned', 'collector_on_way', 'collector_arrived'], collector: { name: 'Anitha Joseph', phone: '+919895066778', eta: 0 } },
  { id: 'bk_4519', code: 'B4519', type: 'doctor', mode: 'video', status: 'confirmed', patientId: 'pt_priya', providerId: 'pr_meera', hospitalId: 'h_malabar', startsInMin: 9, durationMin: 15, history: ['pending_payment', 'confirmed'] },
  { id: 'bk_d088', code: 'D0088', type: 'diet', mode: 'video', status: 'confirmed', patientId: 'pt_priya', providerId: 'pr_neha', hospitalId: 'h_nourish', startsInMin: 4 * D + 300, durationMin: 30, history: ['pending_payment', 'confirmed'] },
  { id: 'bk_4410', code: 'B4410', type: 'doctor', mode: 'clinic', status: 'completed', patientId: 'pt_priya', providerId: 'pr_anil', hospitalId: 'h_periyar', startsInMin: -16 * D, durationMin: 30, history: ['pending_payment', 'confirmed', 'checked_in', 'with_doctor', 'completed'], tokenNo: 3 },
  { id: 'bk_4471', code: 'B4471', type: 'doctor', mode: 'video', status: 'cancelled_by_clinic', patientId: 'pt_priya', providerId: 'pr_fathima', hospitalId: 'h_malabar', startsInMin: -3 * D, durationMin: 15,
    history: ['pending_payment', 'confirmed', 'cancelled_by_clinic'], cancelledBy: 'clinic', cancelReason: 'Doctor called in for an emergency' },
  { id: 'bk_l198', code: 'L198', type: 'lab', mode: 'home', status: 'report_ready', patientId: 'pt_priya', labTestIds: ['lt_fbc'], hospitalId: 'h_cochinlab', startsInMin: -D - 120, durationMin: 60, addressId: 'ad_home',
    history: ['pending_payment', 'confirmed', 'collector_assigned', 'collector_on_way', 'sample_collected', 'processing', 'report_ready'], collector: { name: 'Suresh Kumar', phone: '+919847012345', eta: 0 } },
  { id: 'bk_l205', code: 'L205', type: 'lab', mode: 'lab_visit', status: 'processing', patientId: 'pt_priya', labTestIds: ['lt_thy'], hospitalId: 'h_cochinlab', startsInMin: -240, durationMin: 60, history: ['pending_payment', 'confirmed', 'checked_in', 'sample_collected', 'processing'] },
  { id: 'bk_l150', code: 'L150', type: 'lab', mode: 'home', status: 'report_ready', patientId: 'pt_lakshmi', labTestIds: ['lt_dm'], hospitalId: 'h_cochinlab', startsInMin: -16 * D, durationMin: 60, addressId: 'ad_parents',
    history: ['pending_payment', 'confirmed', 'collector_assigned', 'collector_on_way', 'sample_collected', 'processing', 'report_ready'], collector: { name: 'Anitha Joseph', phone: '+919895066778', eta: 0 } },
  { id: 'bk_4488', code: 'B4488', type: 'doctor', mode: 'clinic', status: 'completed', patientId: 'pt_lakshmi', providerId: 'pr_fathima', hospitalId: 'h_malabar', startsInMin: -3 * D - 60, durationMin: 30, payMode: 'at_clinic',
    history: ['confirmed', 'checked_in', 'with_doctor', 'completed'], tokenNo: 12 },
];

export const seedPrescriptions: (Omit<MockPrescription, 'signedAt'> & { offsetMin: number })[] = [
  { id: 'rx_4410', bookingId: 'bk_4410', diagnosis: 'Viral fever with mild throat infection. Stay hydrated and rest for 3 days.', offsetMin: -16 * D + 30,
    medicines: [
      { name: 'Paracetamol 500 mg', dose: '1 tablet', frequency: '1-1-1', days: 3, notes: 'after food' },
      { name: 'Cetirizine 10 mg', dose: '1 tablet', frequency: '0-0-1', days: 5, notes: 'at night' },
      { name: 'ORS', dose: '1 sachet in water', frequency: 'SOS', days: null, notes: 'when needed' },
    ],
    advice: 'Warm fluids, salt-water gargles, avoid cold drinks.', tests: ['Complete blood count (CBC)', 'Blood sugar fasting'], followUpInDays: 7 },
  { id: 'rx_4488', bookingId: 'bk_4488', diagnosis: 'Type 2 diabetes, fair control. Continue diet changes.', offsetMin: -3 * D - 20,
    medicines: [{ name: 'Metformin 500 mg', dose: '1 tablet', frequency: '1-0-1', days: 30, notes: 'after food' }],
    advice: 'Walk 30 minutes daily. Repeat HbA1c in 3 months.', tests: ['HbA1c'], followUpInDays: 14 },
];
export const seedReports: (Omit<MockLabReport, 'releasedAt'> & { offsetMin: number | null })[] = [
  { id: 'rp_l198', bookingId: 'bk_l198', patientId: 'pt_priya', status: 'ready', summary: { inRange: 31, flagged: 3, total: 34 }, offsetMin: -60, sharedWith: [] },
  { id: 'rp_l205', bookingId: 'bk_l205', patientId: 'pt_priya', status: 'processing', summary: null, offsetMin: null, sharedWith: [] },
  { id: 'rp_l150', bookingId: 'bk_l150', patientId: 'pt_lakshmi', status: 'ready', summary: { inRange: 4, flagged: 0, total: 4 }, offsetMin: -15 * D, sharedWith: ['Dr. Fathima Rasheed'] },
];

export const seedNotifications: (Omit<AppNotification, 'sentAt' | 'readAt'> & { offsetMin: number; read: boolean })[] = [
  { id: 'nt_0', kind: 'collector_arrived', title: 'Collector has arrived', body: "Anitha Joseph is at your parents' home for your mother's diabetes panel.", data: { path: '/booking/bk_l212', bookingId: 'bk_l212' }, offsetMin: -2, read: false },
  { id: 'nt_1', kind: 'collector_on_way', title: 'Collector arriving in 8 mins', body: 'Suresh Kumar is on the way for your full body checkup.', data: { path: '/booking/bk_l210', bookingId: 'bk_l210' }, offsetMin: -5, read: false },
  { id: 'nt_2', kind: 'booking_confirmed', title: 'Booking confirmed', body: 'Dr. Anil Kurian, tomorrow. Details also sent on WhatsApp.', data: { path: '/booking/bk_4502', bookingId: 'bk_4502' }, offsetMin: -50, read: false },
  { id: 'nt_3', kind: 'report_ready', title: 'Report ready', body: 'Your full body checkup report is in the app.', data: { path: '/reports', reportId: 'rp_l198' }, offsetMin: -D, read: true },
  { id: 'nt_4', kind: 'refund_sent', title: 'Refund sent · ₹519', body: 'For your cancelled video consult. Reaches your bank in 5 to 7 working days.', data: { bookingId: 'bk_4471', path: '/booking/bk_4471' }, offsetMin: -2 * D, read: true },
  { id: 'nt_5', kind: 'follow_up_due', title: 'Follow-up due', body: 'Dr. Fathima Rasheed asked to see your mother again in 2 weeks.', data: { providerId: 'pr_fathima', path: '/provider/pr_fathima' }, offsetMin: -2 * D - 300, read: true },
];
