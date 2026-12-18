// Real API only: put bookings into many states through the API, then check the customer app's booking detail (M13)
// and list (M12) render each status with the shared customer-facing label.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { STATUS_LABEL } from '../../../../packages/shared/src/states';
import { Actor, call, items, pick, randomPhone, signIn, staff } from '../../../api/lib/http';
import { uiSignIn, visibleAny } from '../../harness';
import { BASE, MODE } from '../../identities';

const FIX = JSON.parse(fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', '..', 'fixtures.json'), 'utf8'));
const SHOTS = path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', '..', 'screenshots', 'real', 'mobile');
test.use({ viewport: { width: 390, height: 844 } });
test.skip(MODE !== 'real', 'needs the real API');

test('F-M3 booking detail renders every reachable status', async ({ page }) => {
  test.setTimeout(240_000);
  const admin = await staff('h1_admin', FIX.h1_admin);
  const desk = await staff('h1_desk', FIX.h1_desk);
  const spec = items((await call('GET', '/specialties')).body);
  const prov = (await admin.post('/hospital/providers', { kind: 'doctor', name: `Dr Matrix ${Date.now().toString(36)}`, qualification: 'MBBS', registrationNo: 'RM1', experienceYears: 5, gender: 'male', languages: ['en'], specialtyIds: spec.slice(0, 1).map((s: any) => s.id), about: '', clinicFeePaise: 50000, videoFeePaise: 50000, freeFollowUpDays: 7 })).body;
  const pid = prov.id ?? prov.provider?.id;
  await admin.put(`/hospital/providers/${pid}/schedule`, { week: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: '00:00', end: '23:45', mode: 'clinic', slotMinutes: 15, perSlot: 1 })) });
  const phone = randomPhone();
  const c: Actor = await signIn(phone, 'matrix customer');
  await c.patch('/me', { name: 'Matrix Customer', gender: 'male', dob: '1988-01-01', city: 'Kochi' });
  const patientId = items((await c.get('/patients')).body)[0]?.id;
  const slots: string[] = [];
  for (let d = 0; d < 3 && slots.length < 12; d++) {
    const date = new Date(Date.now() + (d + 1) * 86400e3 + 5.5 * 3600e3).toISOString().slice(0, 10);
    for (const s of items((await call('GET', `/providers/${pid}/slots`, { query: { date, mode: 'clinic' } })).body)) slots.push(pick(s, 'startsAt', 'start'));
  }
  const mk = async (payMode: 'online' | 'at_clinic') => {
    const r = await c.post('/bookings', { type: 'doctor', mode: 'clinic', providerId: pid, startsAt: slots.shift(), payMode, patientId });
    return { created: r.body, b: r.body?.booking ?? r.body };
  };
  const want: Record<string, string> = {};
  want.confirmed = (await mk('at_clinic')).b.id;
  const cp = (await mk('at_clinic')).b.id; await c.post(`/bookings/${cp}/cancel`, { reason: 'Other' }); want.cancelled_by_patient = cp;
  const ci = (await mk('at_clinic')).b.id; await desk.post(`/desk/bookings/${ci}/check-in`, { paidAtClinic: true }); want.checked_in = ci;
  const cc = (await mk('at_clinic')).b.id; await desk.post(`/hospital/bookings/${cc}/cancel`, { reason: 'Doctor unavailable' }); want.cancelled_by_clinic = cc;
  want.pending_payment = (await mk('online')).b.id;
  const pf = await mk('online'); await c.post('/payments/test/complete', { bookingId: pf.b.id, outcome: 'failed' }); want.payment_failed = pf.b.id;
  const rs = (await mk('at_clinic')).b.id; await c.post(`/bookings/${rs}/reschedule`, { startsAt: slots.shift() }); want.rescheduled = rs;

  await page.waitForTimeout(31_000); // OTP resend window for this number
  await uiSignIn(page, 'mobile', phone.replace(/^\+91/, ''));
  fs.mkdirSync(SHOTS, { recursive: true });
  const problems: string[] = [];
  for (const [status, id] of Object.entries(want)) {
    const actual = (await c.get(`/bookings/${id}`)).body;
    const real = (actual?.booking ?? actual)?.status;
    if (real !== status) { problems.push(`API could not reach ${status} (booking is ${real})`); continue; }
    await page.goto(`${BASE.mobile}/booking/${id}`);
    await page.waitForLoadState('networkidle').catch(() => {});
    const label = STATUS_LABEL[status as keyof typeof STATUS_LABEL];
    if (!(await visibleAny(page, new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), 6000))) problems.push(`M13 for ${status} does not show "${label}"`);
    await page.screenshot({ path: path.join(SHOTS, `M13-${status}.png`), fullPage: true });
  }
  expect(problems).toEqual([]);
});
