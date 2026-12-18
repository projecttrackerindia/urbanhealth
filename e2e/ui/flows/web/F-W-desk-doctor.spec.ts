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
  const dlg = page.getByRole('dialog');
  await expect(dlg, 'check-in dialog').toBeVisible({ timeout: 8000 });
  // pay-at-clinic: pick a method and confirm the money was received before the button enables
  const got = dlg.getByLabel(/I have received/i);
  if (await got.count()) { await dlg.getByText(/^UPI$/).first().click().catch(() => {}); await got.check(); }
  await dlg.getByRole('button', { name: /Collected|Check in/i }).last().click();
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
  // A checked-in patient: the consult page itself has "Start consult" (checked_in → with_doctor) before writing.
  if (await page.getByRole('button', { name: /^Start consult$/i }).isVisible({ timeout: 3000 }).catch(() => false)) {
    await page.getByRole('button', { name: /^Start consult$/i }).click();
    await visibleAny(page, /Consult started|With doctor/i, 8000);
  }
  // The form repopulates from the server after "Start consult"; let that settle, then fill and verify each field.
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(1500);
  for (const [label, value] of [[/^Diagnosis$/i, 'Viral fever'], [/^Medicine 1 name$/i, 'Paracetamol 500 mg'], [/^Medicine 1 dose$/i, '1 tablet'], [/^Medicine 1 days$/i, '3']] as const) {
    const f = page.getByLabel(label).first();
    await f.fill(value);
    await expect(f, `field ${label}`).toHaveValue(value);
  }
  await shot(page, 'F-W2-consult');
  await clickFirst(page, /Sign and send|Update and send|Save prescription|Resend/i);
  expect(await visibleAny(page, /saved|sent|signed|updated/i, 10000), 'prescription saved feedback').toBe(true);
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: /^Complete consult$/i }).click();
  const dlg = page.getByRole('dialog').filter({ hasText: /Complete this consult/i });
  await expect(dlg, 'confirm dialog "Complete this consult?"').toBeVisible({ timeout: 8000 });
  await dlg.getByRole('button', { name: /^Complete$/ }).click();
  expect(await visibleAny(page, /Consult completed/i, 10000), 'completion toast').toBe(true);
  await shot(page, 'F-W2-after-complete');
});

test('F-W3 lab staff assigns a collector', async ({ page }) => {
  await uiSignIn(page, 'web', identity('web', 'lab_staff'));
  await page.goto(BASE.web + '/lab');
  await clickFirst(page, /Assign collector/i);
  const dlg = page.getByRole('dialog');
  await expect(dlg, 'assign dialog').toBeVisible({ timeout: 8000 });
  await dlg.getByLabel(/Collector/i).selectOption({ index: 1 });
  await dlg.getByRole('button', { name: /^Assign$/ }).click();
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
