// Before a real-API UI pass: make sure "today" has work on every partner screen regardless of the time of day.
// Seeded doctor/dietitian get a 24×7 schedule (e2e DB only), then customers book later-today slots:
// 2 clinic visits (one stays confirmed for desk Check in, one checked in for the doctor), 1 dietitian video, 1 lab home visit.
import fs from 'node:fs';
import path from 'node:path';
import { call, items, pick, randomPhone, signIn, staff } from '../api/lib/http';
const FIX = JSON.parse(fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'fixtures.json'), 'utf8'));
const as = (k: string) => staff(k, FIX[k]);
const ist = (d: Date) => new Date(d.getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);
const log = (...a: unknown[]) => console.log('[ui-today]', ...a);

async function providerOf(k: string) { const r = await (await as(k)).get('/doctor/me'); return pick<string>(r.body, 'providerId', 'provider.id', 'id')!; }
async function weekAllDay(admin: any, pid: string, mode: 'clinic' | 'video') {
  const cur = (await admin.get(`/hospital/providers/${pid}/schedule`)).body;
  const keep = (cur?.week ?? cur?.blocks ?? []).filter((b: any) => b.mode !== mode);
  const week = [...keep.map((b: any) => ({ weekday: b.weekday, start: b.start, end: b.end, mode: b.mode, slotMinutes: b.slotMinutes, perSlot: b.perSlot, branchId: b.branchId ?? null })),
    ...[0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: '00:00', end: '23:45', mode, slotMinutes: 15, perSlot: 3 }))];
  let r = await admin.put(`/hospital/providers/${pid}/schedule`, { week });
  if (r.status >= 300) { r = await admin.put(`/hospital/providers/${pid}/schedule`, { week: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: '00:00', end: '23:45', mode, slotMinutes: 15, perSlot: 3 })) }); }
  log('schedule', pid, mode, r.status, r.status >= 300 ? r.text.slice(0, 160) : '');
}
async function nextSlot(pid: string, mode: 'clinic' | 'video', minAheadMin: number) {
  const t0 = Date.now() + minAheadMin * 60e3;
  const r = await call('GET', `/providers/${pid}/slots`, { query: { date: ist(new Date(t0)), mode } });
  const s = items(r.body).find((x: any) => new Date(x.startsAt).getTime() > t0 && x.available !== false && ist(new Date(x.startsAt)) === ist(new Date()));
  return s?.startsAt as string | undefined;
}
async function customer() {
  const c = await signIn(randomPhone(), 'today customer');
  await c.patch('/me', { name: 'Today Patient', gender: 'female', dob: '1991-05-05', city: 'Kochi' });
  const pid = items((await c.get('/patients')).body)[0]?.id;
  return { c, pid };
}
const main = async () => {
  await call('POST', '/test/reset-rate-limits', { body: {} });
  const h1 = await as('h1_admin');
  const doc = await providerOf('h1_doctor');
  const diet = await providerOf('h1_dietitian');
  await weekAllDay(h1, doc, 'clinic');
  await weekAllDay(h1, diet, 'video');
  const desk = await as('h1_desk');
  for (let i = 0; i < 3; i++) {
    const at = await nextSlot(doc, 'clinic', 20 + i * 15);
    if (!at) { log('no clinic slot left today'); break; }
    const { c, pid } = await customer();
    const b = await c.post('/bookings', { type: 'doctor', mode: 'clinic', providerId: doc, startsAt: at, payMode: 'at_clinic', patientId: pid });
    const id = b.body?.booking?.id;
    log('clinic booking', b.status, at);
    if (i === 0 && id) log('check-in', (await desk.post(`/desk/bookings/${id}/check-in`, { paidAtClinic: true, method: 'cash' })).status);
  }
  const vat = await nextSlot(diet, 'video', 5);
  if (vat) {
    const { c, pid } = await customer();
    const b = await c.post('/bookings', { type: 'diet', mode: 'video', providerId: diet, startsAt: vat, payMode: 'online', patientId: pid });
    if (b.body?.booking?.id) await c.post('/payments/test/complete', { bookingId: b.body.booking.id, outcome: 'captured' });
    log('diet video', b.status, vat);
  }
  // Lab home visit today, if the lab still has a slot today.
  const tests = items((await call('GET', '/labs/tests')).body);
  const t = tests.find((x: any) => x.homeCollection) ?? tests[0];
  const ls = items((await call('GET', `/labs/tests/${t.id}/slots`, { query: { date: ist(new Date()), mode: 'home', pincode: FIX.lab_pincode } })).body)
    .find((x: any) => new Date(x.startsAt).getTime() > Date.now() + 10 * 60e3 && x.available !== false);
  if (ls) {
    const { c, pid } = await customer();
    const a = await c.post('/addresses', { label: 'Home', line1: '12 MG Road', area: 'Edappally', city: 'Kochi', pincode: FIX.lab_pincode });
    const b = await c.post('/bookings', { type: 'lab', mode: 'home', labTestIds: [t.id], startsAt: ls.startsAt, payMode: 'online', patientId: pid, addressId: a.body?.id });
    if (b.body?.booking?.id) await c.post('/payments/test/complete', { bookingId: b.body.booking.id, outcome: 'captured' });
    log('lab home', b.status, ls.startsAt);
  } else log('no lab home slot left today (lab hours) — F-W3/W21 assign step depends on time of day');
};
main().catch((e) => { console.error('[ui-today] failed', e); process.exit(0); });
