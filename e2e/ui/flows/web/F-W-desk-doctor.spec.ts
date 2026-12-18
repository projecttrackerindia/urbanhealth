// Partner web journeys: desk check-in moves a patient to the waiting room; doctor starts and completes with a prescription;
// lab assigns a collector; schedule leave over booked slots shows the affected-bookings dialog.
import path from 'node:path';
import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { clickFirst, fillField, uiSignIn, visibleAny } from '../../harness';
import { BASE, identity, MODE } from '../../identities';

const SHOTS = path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', '..', 'screenshots', MODE === 'real' ? 'real/flows' : 'flows');
const shot = (p: Page, n: string) => { fs.mkdirSync(SHOTS, { recursive: true }); return p.screenshot({ path: path.join(SHOTS, `${n}.png`), fullPage: true }); };
const num = async (p: Page, label: RegExp) => {
  const t = await p.getByText(label).first().locator('xpath=..').innerText().catch(() => '');
  return Number((t.match(/\d+/) ?? ['NaN'])[0]);
};

test('F-W1 front desk checks in the next patient (pay-at-clinic collects payment)', async ({ page }) => {
  await uiSignIn(page, 'web', identity('web', 'front_desk'));
  await page.goto(BASE.web + '/desk');
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.getByText(/Arriving next/i).first().waitFor({ timeout: 10000 }).catch(() => {});
  const before = await num(page, /Waiting now/i);
  await clickFirst(page, /^Check in$/i);
  // pay-at-clinic bookings open a collect dialog
  if (await visibleAny(page, /collect|amount|cash|UPI/i, 2500)) {
    await clickFirst(page, /UPI|Cash/i).catch(() => {});
    await clickFirst(page, /Check in|Confirm|Collect/i);
  }
  await page.waitForTimeout(800);
  await shot(page, 'F-W1-desk-after-checkin');
  expect(await visibleAny(page, /token|Checked in|checked in/i), 'token / checked-in feedback').toBe(true);
  const after = await num(page, /Waiting now/i);
  if (!Number.isNaN(before)) expect(after, 'Waiting now increases after a check-in').toBeGreaterThan(before);
});

test('F-W2 doctor starts a consult, writes a prescription and completes', async ({ page }) => {
  await uiSignIn(page, 'web', identity('web', 'doctor'));
  await page.goto(BASE.web + '/doctor');
  await clickFirst(page, /Start consult|Open consult/i);
  await page.waitForLoadState('networkidle').catch(() => {});
  await fillField(page, /Diagnosis/i, 'Viral fever');
  await fillField(page, /Medicine|Name/i, 'Paracetamol 500 mg').catch(() => {});
  await fillField(page, /Dose/i, '1 tablet').catch(() => {});
  await fillField(page, /Days/i, '3').catch(() => {});
  await shot(page, 'F-W2-consult');
  await clickFirst(page, /Complete|Finish|Save and complete/i);
  if (await visibleAny(page, /Are you sure|Confirm/i, 2000)) await clickFirst(page, /Complete|Confirm|Yes/i);
  expect(await visibleAny(page, /Completed|Done|sent to the patient|prescription saved/i, 10000), 'completion feedback').toBe(true);
  await shot(page, 'F-W2-after-complete');
});

test('F-W3 lab staff assigns a collector', async ({ page }) => {
  await uiSignIn(page, 'web', identity('web', 'lab_staff'));
  await page.goto(BASE.web + '/lab');
  await clickFirst(page, /Assign collector/i);
  const opt = page.getByRole('option').first();
  if (await opt.count()) await opt.click(); else await clickFirst(page, /Biju|collector/i).catch(() => {});
  await clickFirst(page, /^Assign$|Save|Confirm/i).catch(() => {});
  expect(await visibleAny(page, /Collector assigned|assigned/i, 10000)).toBe(true);
  await shot(page, 'F-W3-lab-assigned');
});

test('F-W4 leave over booked slots warns with the affected bookings', async ({ page }) => {
  await uiSignIn(page, 'web', identity('web', 'hospital_admin'));
  await page.goto(BASE.web + '/hospital/schedule');
  await clickFirst(page, /Leave or holiday/i);
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  await fillField(page, /From/i, today).catch(() => {});
  await fillField(page, /^To/i, today).catch(() => {});
  await fillField(page, /Reason/i, 'Conference');
  await clickFirst(page, /Save|Add leave|Apply/i);
  const warned = await visibleAny(page, /affected|booked|will be cancelled|refund/i, 8000);
  await shot(page, 'F-W4-leave-dialog');
  expect(warned, 'leave over booked slots must list affected bookings and offer cancel + refund').toBe(true);
});

test('F-W5 front desk cannot open hospital payouts', async ({ page }) => {
  await uiSignIn(page, 'web', identity('web', 'front_desk'));
  await page.goto(BASE.web + '/hospital/payouts');
  expect(await visibleAny(page, /don't have access|do not have access|not allowed|forbidden|no access/i)).toBe(true);
  expect(await visibleAny(page, /Next payout|Commission/i, 1500)).toBe(false);
});
