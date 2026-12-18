import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type { User, Provider, Hospital, LabTest, Patient, Address } from '@prisma/client';
import { buildApp } from '../src/app.js';
import { prisma } from '../src/db.js';
import { deps } from '../src/deps.js';
import { clock } from '../src/lib/clock.js';
import { addDays, istDate, istToUtc } from '../src/lib/time.js';
import type { FakeMessaging } from '../src/adapters/messaging.js';
import type { FakeGateway } from '../src/adapters/payments.js';
import { refreshHospitalSearch } from '../src/services/search.js';
import { invalidateSettings } from '../src/services/settings.js';

export { prisma, clock, deps, istDate, istToUtc, addDays };
export const fakeMsg = () => deps().messaging as FakeMessaging;
export const fakeGw = () => deps().gateway as FakeGateway;

let app: FastifyInstance | null = null;
export async function getApp() {
  if (!app) {
    app = await buildApp({ logger: false });
    await app.ready();
  }
  return app;
}

/** Wipe every table (TRUNCATE, so the append-only ledger trigger is not involved) and reset fakes. */
export async function resetDb() {
  clock.reset();
  invalidateSettings();
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
  if (deps().redis) await deps().redis!.flushdb();
  fakeMsg().clear();
  fakeGw().calls = [];
  fakeGw().failRefunds = false;
}

export function tokenFor(u: Pick<User, 'id' | 'role' | 'hospitalId'>) {
  return app!.jwt.sign({ sub: u.id, role: u.role, hid: u.hospitalId });
}

type Opts = { headers?: Record<string, string>; query?: Record<string, string | number | boolean | undefined> };
export type Res = LightMyRequestResponse & { body: any };

/** Tiny request helper: api(user).get('/v1/...'). Pass null for anonymous. */
export function api(u: Pick<User, 'id' | 'role' | 'hospitalId'> | null) {
  const call = async (method: string, url: string, body?: unknown, o: Opts = {}): Promise<Res> => {
    const a = await getApp();
    const qs = o.query ? Object.fromEntries(Object.entries(o.query).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)])) : undefined;
    const res = await a.inject({
      method: method as any, url, query: qs,
      headers: { ...(u ? { authorization: `Bearer ${tokenFor(u)}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(o.headers ?? {}) },
      payload: body !== undefined ? JSON.stringify(body) : undefined,
    });
    let parsed: any = res.body;
    try { parsed = JSON.parse(res.body); } catch { /* text */ }
    return Object.assign(res, { body: parsed }) as Res;
  };
  return {
    get: (url: string, o?: Opts) => call('GET', url, undefined, o),
    post: (url: string, body: unknown = {}, o?: Opts) => call('POST', url, body, o),
    put: (url: string, body: unknown = {}, o?: Opts) => call('PUT', url, body, o),
    patch: (url: string, body: unknown = {}, o?: Opts) => call('PATCH', url, body, o),
    del: (url: string, o?: Opts) => call('DELETE', url, undefined, o),
  };
}

/** IST date string n days from now. */
export const day = (n: number) => addDays(istDate(clock.now()), n);
/** ISO time for an IST date + HH:MM. */
export const at = (date: string, hhmm: string) => istToUtc(date, hhmm).toISOString();

export type World = Awaited<ReturnType<typeof makeWorld>>;

/**
 * Two clinics (A Kochi, B Bengaluru) and a lab, all live; every role on each; doctors with daily clinic 09:00–13:00
 * (15 min, 1 per slot) and video 19:00–21:00; a group-slot doctor (perSlot 3); a dietitian; customers with family.
 */
export async function makeWorld() {
  const specs = await Promise.all([['General Physician', 'general-physician'], ['Cardiology', 'cardiology'], ['Dermatology', 'dermatology']].map(([name, slug]) => prisma.specialty.create({ data: { name: name!, slug: slug! } })));
  const hosp = async (name: string, type: 'hospital' | 'clinic' | 'lab', city: string, area: string, lat: number, lng: number, extra: Partial<Hospital> = {}) => {
    const h = await prisma.hospital.create({ data: { name, slug: name.toLowerCase().replace(/\W+/g, '-'), type, status: 'live', city, area, lat, lng, gstin: '32AABCP1234F1Z5', pan: 'AABCP1234F', bankAccountRef: 'acc_test123', agreementAcceptedAt: new Date(), ...(extra as any) } });
    const br = await prisma.branch.create({ data: { hospitalId: h.id, name: 'Main', line1: '1 Main Road', area, city, pincode: '682020', lat, lng } });
    return { h, br };
  };
  const A = await hosp('Alpha Hospital', 'hospital', 'Kochi', 'Kadavanthra', 9.9663, 76.2989);
  const B = await hosp('Beta Clinic', 'clinic', 'Bengaluru', 'Jayanagar', 12.925, 77.5938, { commissionBps: 1200 });
  const L = await hosp('Lambda Labs', 'lab', 'Kochi', 'Edappally', 10.0261, 76.3125, { homePincodes: ['682020', '682024'], labPerSlot: 3, homePerSlot: 2 });

  const user = (role: User['role'], hospitalId: string | null, name: string, phone: string) => prisma.user.create({ data: { role, hospitalId, name, phone, profileComplete: true } });
  let n = 0;
  const ph = () => `+9190000${String(++n).padStart(5, '0')}`;
  const staffFor = async (hid: string, tag: string) => ({
    admin: await user('hospital_admin', hid, `${tag} Admin`, ph()),
    desk: await user('front_desk', hid, `${tag} Desk`, ph()),
    lab: await user('lab_staff', hid, `${tag} Lab`, ph()),
    collector: await user('collector', hid, `${tag} Collector`, ph()),
    collector2: await user('collector', hid, `${tag} Collector 2`, ph()),
  });
  const sA = await staffFor(A.h.id, 'A');
  const sB = await staffFor(B.h.id, 'B');
  const sL = await staffFor(L.h.id, 'L');

  const provider = async (hid: string, branchId: string, name: string, kind: 'doctor' | 'dietitian', o: { perSlot?: number; specialtyId?: string; clinicFee?: number; videoFee?: number; gender?: 'male' | 'female'; languages?: string[] } = {}) => {
    const u = await user(kind, hid, name, ph());
    const p = await prisma.provider.create({ data: { hospitalId: hid, userId: u.id, kind, name, qualification: kind === 'doctor' ? 'MBBS, MD' : 'MSc Nutrition', registrationNo: `REG${n}`, gender: o.gender ?? 'female', languages: o.languages ?? ['en', 'ml'], specialtyIds: o.specialtyId ? [o.specialtyId] : [], clinicFeePaise: o.clinicFee ?? 50000, videoFeePaise: o.videoFee ?? 40000 } });
    const rows = [0, 1, 2, 3, 4, 5, 6].flatMap((w) => [
      { providerId: p.id, branchId, weekday: w, start: '09:00', end: '13:00', mode: 'clinic' as const, slotMinutes: 15, perSlot: o.perSlot ?? 1 },
      { providerId: p.id, branchId: null, weekday: w, start: '19:00', end: '21:00', mode: 'video' as const, slotMinutes: 15, perSlot: 1 },
    ]);
    await prisma.schedule.createMany({ data: rows });
    return { p, u };
  };
  const docA = await provider(A.h.id, A.br.id, 'Dr. Anjali Menon', 'doctor', { specialtyId: specs[0]!.id });
  const docA2 = await provider(A.h.id, A.br.id, 'Dr. Thomas Kurian', 'doctor', { specialtyId: specs[1]!.id, clinicFee: 90000, gender: 'male', languages: ['en'] });
  const groupA = await provider(A.h.id, A.br.id, 'Dr. Group Slot', 'doctor', { perSlot: 3, specialtyId: specs[0]!.id });
  const dietA = await provider(A.h.id, A.br.id, 'Sreeja Mohan', 'dietitian', { clinicFee: 60000, videoFee: 50000 });
  const docB = await provider(B.h.id, B.br.id, 'Dr. Rahul Rao', 'doctor', { specialtyId: specs[0]!.id, clinicFee: 60000, gender: 'male', languages: ['en', 'kn'] });

  const tests: LabTest[] = [];
  for (const [i, t] of [['Complete Blood Count', 'CBC', 35000, true], ['Lipid Profile', 'LIPID', 60000, true], ['Stool Routine', 'STOOL', 20000, false]].entries()) {
    tests.push(await prisma.labTest.create({ data: { hospitalId: L.h.id, name: t[0] as string, code: t[1] as string, includes: i === 1 ? ['LDL', 'HDL', 'Triglycerides'] : ['Haemoglobin'], sampleType: 'Blood', priceP: t[2] as number, homeCollection: t[3] as boolean } }));
  }
  const uh = {
    ops: await user('uh_ops', null, 'Ops', ph()), support: await user('uh_support', null, 'Support', ph()),
    finance: await user('uh_finance', null, 'Finance', ph()), super: await user('uh_super', null, 'Super', ph()),
  };
  const cust = async (name: string) => {
    const u = await prisma.user.create({ data: { name, phone: ph(), role: 'customer', profileComplete: true, gender: 'male', dob: new Date('1990-01-01') } });
    const self = await prisma.patient.create({ data: { ownerUserId: u.id, name, relation: 'self' } });
    const mother = await prisma.patient.create({ data: { ownerUserId: u.id, name: `${name} Mother`, relation: 'mother' } });
    const addr = await prisma.address.create({ data: { userId: u.id, label: 'Home', line1: '1 Lane', area: 'Kadavanthra', city: 'Kochi', pincode: '682020' } });
    return { u, self, mother, addr };
  };
  const c1 = await cust('Ravi Kumar');
  const c2 = await cust('Deepa Thomas');
  for (const h of [A.h, B.h, L.h]) await refreshHospitalSearch(h.id);
  return { specs, A, B, L, sA, sB, sL, docA, docA2, groupA, dietA, docB, tests, uh, c1, c2 };
}

/** Book through the API and (optionally) pay in test mode. */
export async function bookVia(customer: { u: User; self: Patient; addr?: Address }, body: Record<string, unknown>, pay: 'captured' | 'failed' | 'none' = 'captured') {
  const r = await api(customer.u).post('/v1/bookings', { patientId: customer.self.id, payMode: 'online', ...body });
  if (r.statusCode !== 201) throw new Error(`booking failed ${r.statusCode} ${JSON.stringify(r.body)}`);
  if (pay !== 'none' && r.body.payment) {
    const p = await api(customer.u).post('/v1/payments/test/complete', { bookingId: r.body.booking.id, outcome: pay });
    if (p.statusCode !== 200) throw new Error(`pay failed ${JSON.stringify(p.body)}`);
  }
  return prisma.booking.findUniqueOrThrow({ where: { id: r.body.booking.id } });
}

export const doctorBooking = (w: World, o: { date?: string; time?: string; mode?: 'clinic' | 'video'; provider?: Provider; payMode?: 'online' | 'at_clinic'; customer?: World['c1']; patientId?: string } = {}, pay: 'captured' | 'failed' | 'none' = 'captured') => {
  const mode = o.mode ?? 'clinic';
  const p = o.provider ?? w.docA.p;
  return bookVia(o.customer ?? w.c1, { type: p.kind === 'dietitian' ? 'diet' : 'doctor', mode, providerId: p.id, startsAt: at(o.date ?? day(2), o.time ?? (mode === 'video' ? '19:00' : '10:00')), payMode: o.payMode ?? 'online', ...(o.patientId ? { patientId: o.patientId } : {}) }, pay);
};

export const labBooking = (w: World, o: { date?: string; time?: string; mode?: 'home' | 'lab_visit'; tests?: string[]; customer?: World['c1'] } = {}, pay: 'captured' | 'failed' | 'none' = 'captured') => {
  const c = o.customer ?? w.c1;
  const mode = o.mode ?? 'home';
  return bookVia(c, { type: 'lab', mode, labTestIds: o.tests ?? [w.tests[0]!.id], startsAt: at(o.date ?? day(2), o.time ?? '08:00'), ...(mode === 'home' ? { addressId: c.addr.id } : {}) }, pay);
};

/** Sum of ledger entries for a booking must equal captured − refunded (CONTRACT §6). */
export async function assertLedgerBalanced(bookingId: string) {
  const [led, pays, refs] = await Promise.all([
    prisma.ledgerEntry.aggregate({ where: { bookingId }, _sum: { amountPaise: true } }),
    prisma.payment.aggregate({ where: { bookingId, capturedAt: { not: null } }, _sum: { amountPaise: true } }),
    prisma.refund.aggregate({ where: { bookingId, status: { not: 'failed' } }, _sum: { amountPaise: true } }),
  ]);
  const gateway = (pays._sum.amountPaise ?? 0) - (refs._sum.amountPaise ?? 0);
  return { ledger: led._sum.amountPaise ?? 0, gateway };
}

export const settle = () => new Promise((r) => setTimeout(r, 20));
