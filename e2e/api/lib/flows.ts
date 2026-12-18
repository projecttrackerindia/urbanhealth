// Business helpers shared by the scenario suites.
import fs from 'node:fs';
import path from 'node:path';
import { expect } from 'vitest';
import { Actor, call, describeRes, errCode, items, pick, staff, type Res } from './http';

const FIX = JSON.parse(fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'fixtures.json'), 'utf8'));
export const fx = (key: string): string => process.env[`E2E_${key.toUpperCase()}`] ?? FIX[key];
export const as = (key: string) => staff(key, fx(key));

export const PLATFORM_FEE = 1900;
export const HOUR = 3_600_000;
export const MIN = 60_000;

// ---------- assertions ----------
export function ok(r: Res, what = '') {
  expect(r.status, `${what} expected 2xx, got ${describeRes(r)}`).toBeGreaterThanOrEqual(200);
  expect(r.status, `${what} expected 2xx, got ${describeRes(r)}`).toBeLessThan(300);
  return r.body;
}
/** Expect one of the statuses; optional error code; error body shape (§7). */
export function denied(r: Res, statuses: number[] = [403, 404], code?: string | RegExp, what = '') {
  expect(statuses, `${what} expected ${statuses.join('/')} got ${describeRes(r)}`).toContain(r.status);
  expect(r.body?.error?.code, `${what} error body must be {error:{code,message}}: ${r.text.slice(0, 200)}`).toBeTypeOf('string');
  if (code) expect(errCode(r)).toMatch(code);
}
export const bookingOf = (b: any) => b?.booking ?? b;
export const statusOf = (b: any) => bookingOf(b)?.status;

// ---------- test hooks (clock + jobs) ----------
let hookProbe: Promise<boolean> | null = null;
export function hooksAvailable(): Promise<boolean> {
  if (!hookProbe) hookProbe = call('GET', '/test/clock').then((r) => r.status === 200).catch(() => false);
  return hookProbe;
}
export async function setClock(at: Date) { ok(await call('POST', '/test/clock', { body: { now: at.toISOString() } }), 'set clock'); }
export async function resetClock() { await call('POST', '/test/clock', { body: { now: null } }); }
export async function runJob(name: string) { return ok(await call('POST', `/test/jobs/${name}/run`, { body: {} }), `run job ${name}`); }
export async function resetRateLimits() { return call('POST', '/test/reset-rate-limits', { body: {} }); }

// ---------- hospitals / providers ----------
export type Ctx = { admin: Actor; hospitalId: string };
export async function hospital(key: 'h1' | 'h2' | 'lab'): Promise<Ctx> {
  const admin = await as(`${key}_admin`);
  return { admin, hospitalId: admin.hospitalId! };
}

const ALL_WEEK = (mode: 'clinic' | 'video', slotMinutes: number, perSlot: number) =>
  [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: '00:00', end: '23:45', mode, slotMinutes, perSlot }));

/**
 * Creates a provider with a 24×7 schedule so any lead time can be booked.
 * Returns the provider plus its id.
 */
export async function ownProvider(ctx: Ctx, o: { mode?: 'clinic' | 'video'; kind?: 'doctor' | 'dietitian'; feePaise?: number; perSlot?: number; slotMinutes?: number; name?: string } = {}) {
  const mode = o.mode ?? 'clinic';
  const fee = o.feePaise ?? 50000;
  const spec = items(ok(await call('GET', '/specialties'), 'specialties'));
  const body = {
    kind: o.kind ?? 'doctor', name: o.name ?? `Dr E2E ${Date.now().toString(36)}`, qualification: 'MBBS', registrationNo: `KMC${Date.now()}`,
    experienceYears: 8, gender: 'female', languages: ['en'], specialtyIds: spec.slice(0, 1).map((s: any) => s.id), about: 'E2E test provider',
    clinicFeePaise: fee, videoFeePaise: fee, freeFollowUpDays: 7, status: 'active',
  };
  const p = ok(await ctx.admin.post('/hospital/providers', body), 'create provider');
  const provider = p.provider ?? p;
  const sched = { week: ALL_WEEK(mode, o.slotMinutes ?? 15, o.perSlot ?? 1) };
  ok(await ctx.admin.put(`/hospital/providers/${provider.id}/schedule`, sched), 'put schedule');
  return provider as { id: string; [k: string]: any };
}

const istDate = (d: Date) => new Date(d.getTime() + 5.5 * HOUR).toISOString().slice(0, 10);

/** First free slot starting at least `minAheadMs` from now (and before maxAheadMs when given). */
export async function findSlot(providerId: string, mode: 'clinic' | 'video', minAheadMs: number, maxAheadMs = minAheadMs + 6 * HOUR): Promise<{ startsAt: string }> {
  const lo = Date.now() + minAheadMs;
  for (let day = 0; day < 4; day++) {
    const date = istDate(new Date(lo + day * 24 * HOUR));
    const r = await call('GET', `/providers/${providerId}/slots`, { query: { date, mode } });
    ok(r, 'slots');
    const slots = items(r.body).length ? items(r.body) : (r.body?.slots ?? r.body ?? []);
    for (const s of slots) {
      const st = pick<string>(s, 'startsAt', 'start', 'time');
      const free = pick<number>(s, 'remaining', 'available', 'free');
      if (!st) continue;
      const t = new Date(st).getTime();
      if (t >= lo && t <= Date.now() + maxAheadMs && (free === undefined || (free as any) === true || free > 0)) return { startsAt: new Date(t).toISOString() };
    }
  }
  throw new Error(`no free ${mode} slot for provider ${providerId} between +${minAheadMs / MIN}m and +${maxAheadMs / MIN}m`);
}

export async function selfPatient(c: Actor): Promise<string> {
  const list = items(ok(await c.get('/patients'), 'patients'));
  const self = list.find((p: any) => p.relation === 'self') ?? list[0];
  if (self) return self.id;
  return ok(await c.post('/patients', { name: c.user?.name ?? 'Self', relation: 'self', gender: 'female', dob: '1990-04-12' })).id;
}

export type BookOpts = { type?: 'doctor' | 'lab' | 'diet'; mode: 'clinic' | 'video' | 'home' | 'lab_visit'; providerId?: string; labTestIds?: string[]; startsAt: string; payMode?: 'online' | 'at_clinic'; patientId?: string; addressId?: string; idem?: string };
export async function book(c: Actor, o: BookOpts) {
  const patientId = o.patientId ?? (await selfPatient(c));
  const body = { type: o.type ?? 'doctor', mode: o.mode, providerId: o.providerId, labTestIds: o.labTestIds, startsAt: o.startsAt, payMode: o.payMode ?? 'online', patientId, addressId: o.addressId, notes: 'e2e' };
  return c.post('/bookings', body, o.idem ? { idem: o.idem } : {});
}

/** Test-mode payment completion (PAYMENTS_MODE=test). */
export async function pay(c: Actor, created: any, outcome: 'success' | 'failure' = 'success') {
  const b = bookingOf(created);
  const orderId = pick<string>(created, 'payment.razorpayOrderId', 'payment.orderId', 'razorpayOrderId');
  void orderId;
  return c.post('/payments/test/complete', { bookingId: b.id, outcome: outcome === 'success' ? 'captured' : 'failed', method: 'upi' });
}

export async function bookAndPay(c: Actor, o: BookOpts) {
  const created = ok(await book(c, o), 'create booking');
  if (statusOf(created) === 'pending_payment') ok(await pay(c, created), 'test payment');
  const b = ok(await c.get(`/bookings/${bookingOf(created).id}`), 'get booking');
  return { created, booking: bookingOf(b) };
}

export async function getBooking(c: Actor, id: string) { return bookingOf(ok(await c.get(`/bookings/${id}`), 'get booking')); }

/** Clinic cancel (hospital_admin / front_desk / lab_staff): POST /hospital/bookings/:id/cancel. */
export async function clinicCancel(a: Actor, id: string, reason = 'Doctor unavailable'): Promise<Res> {
  return a.post(`/hospital/bookings/${id}/cancel`, { reason });
}

/** Provider id of a signed-in doctor/dietitian (GET /doctor/me). */
export async function myProviderId(doc: Actor): Promise<string> {
  const me = ok(await doc.get('/doctor/me'), 'doctor/me');
  const id = pick<string>(me, 'providerId', 'provider.id', 'id');
  expect(id, `/doctor/me should expose the provider id: ${JSON.stringify(me).slice(0, 200)}`).toBeTruthy();
  return id!;
}

/** Lab report upload: JSON with base64 file (LabReportBody). */
export async function uploadReport(staffActor: Actor, bookingId: string, summary = { inRange: 30, flagged: 2 }) {
  return staffActor.post(`/lab/bookings/${bookingId}/report`, { fileBase64: Buffer.from('%PDF-1.4\n% e2e report\n').toString('base64'), contentType: 'application/pdf', summary });
}

export async function prescription(doc: Actor, bookingId: string, followUpInDays = 7) {
  return doc.post(`/doctor/bookings/${bookingId}/prescription`, {
    diagnosis: 'Viral fever', advice: 'Rest, fluids', tests: ['CBC'], followUpInDays,
    medicines: [{ name: 'Paracetamol 500 mg', dose: '1 tablet', frequency: '1-1-1', days: 3, notes: 'after food' }],
  });
}

/** Ledger invariant (§6): sum of entries = captured − refunded for this booking (admin view). */
export async function checkLedger(admin: Actor, bookingId: string) {
  const d = ok(await admin.get(`/admin/bookings/${bookingId}`), 'admin booking detail');
  const ledger = items(d.ledger ?? d.ledgerEntries ?? []);
  const pays = items(d.payments ?? []);
  const refunds = items(d.refunds ?? []);
  const captured = pays.filter((p: any) => ['captured', 'refunded', 'partially_refunded'].includes(p.status)).reduce((s: number, p: any) => s + p.amountPaise, 0);
  const refunded = refunds.filter((r: any) => r.status !== 'failed').reduce((s: number, r: any) => s + r.amountPaise, 0);
  return { detail: d, ledger, captured, refunded, events: items(d.events ?? d.timeline ?? []) };
}
