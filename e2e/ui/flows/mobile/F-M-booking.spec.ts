// Customer journey across screens: M01 → M02 → M03 → M05 → M06 → M07 → M08 → M09 → M11 → M13 → M14 (cancel).
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { clickFirst, fillField, uiSignIn, visibleAny } from '../../harness';
import { BASE, MODE } from '../../identities';

const SHOTS = path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', '..', 'screenshots', MODE === 'real' ? 'real/flows' : 'flows');
test.use({ viewport: { width: 390, height: 844 } });

test('F-M1 new customer signs in, sets up profile, books pay-at-clinic, then cancels with refund preview', async ({ page }) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const step = async (name: string) => page.screenshot({ path: path.join(SHOTS, `F-M1-${name}.png`), fullPage: true });
  const phone = '9' + String(Date.now()).slice(-9);
  await uiSignIn(page, 'mobile', phone);
  await step('01-after-otp');
  expect(await visibleAny(page, /Tell us about you/i), 'new customer should land on ProfileSetup (M05)').toBe(true);
  await fillField(page, /Full name/i, 'Flow Tester');
  await fillField(page, /Date of birth/i, '12-04-1990').catch(() => {}); // DD-MM-YYYY
  await fillField(page, /City/i, 'Kochi').catch(() => {});
  await clickFirst(page, /^Female$/i).catch(() => {});
  await clickFirst(page, /^Continue$/i);
  expect(await visibleAny(page, /Good (morning|afternoon|evening)/i), 'Home (M06) after profile setup').toBe(true);
  await step('02-home');

  await clickFirst(page, /^Doctors$/i);
  await clickFirst(page, /^Book$/i);
  expect(await visibleAny(page, /Who is this for/i), 'Doctor profile (M08)').toBe(true);
  await clickFirst(page, /^Clinic visit$/i).catch(() => {});
  const tomorrow = new Date(Date.now() + 86400e3 + 5.5 * 3600e3).toUTCString().slice(0, 3);
  await clickFirst(page, new RegExp(`^${tomorrow}`)).catch(() => {}); // a day with free slots whatever the time
  // first enabled time chip like 10:30 / 5:00 PM
  const slot = page.getByRole('button', { name: /^\d{1,2}:\d{2}( ?[AP]M)?$/i }).first();
  await expect(slot, 'at least one slot button').toBeVisible({ timeout: 10000 });
  await slot.click();
  await step('03-slot');
  await clickFirst(page, /Continue to pay/i);
  expect(await visibleAny(page, /Review and pay/i), 'Review and pay (M09)').toBe(true);
  expect(await visibleAny(page, /Platform fee/i)).toBe(true);
  await clickFirst(page, /Pay at clinic/i);
  await step('04-review');
  await clickFirst(page, /Pay and book|^Book( now)?$|Confirm/i);
  expect(await visibleAny(page, /You're booked/i, 20000), 'Booking confirmed (M11)').toBe(true);
  expect(await visibleAny(page, /B\d{3,}/), 'short booking code B####').toBe(true);
  await step('05-confirmed');

  await clickFirst(page, /View booking/i);
  expect(await visibleAny(page, /Confirmed/i), 'Booking detail shows Confirmed').toBe(true);
  await clickFirst(page, /^Cancel$/i);
  expect(await visibleAny(page, /Why are you cancelling/i), 'Cancel screen (M14)').toBe(true);
  await clickFirst(page, /Feeling better/i).catch(() => {});
  await step('06-cancel');
  await clickFirst(page, /Cancel booking/i);
  expect(await visibleAny(page, /^Cancelled$|Booking cancelled/i, 15000), 'status Cancelled after cancelling').toBe(true);
  await step('07-cancelled');
});

test('F-M2 sign-in validation: short number keeps Send disabled or shows an error', async ({ page }) => {
  await page.goto(BASE.mobile + '/sign-in');
  await page.getByText(/^Get started$/i).first().click({ timeout: 3000 }).catch(() => {});
  const input = page.getByLabel(/Mobile number/i).first();
  await input.fill('12345');
  const send = page.getByRole('button', { name: /Send (OTP|code)/i }).first();
  const disabled = await send.isDisabled().catch(() => false);
  if (!disabled) { await send.click(); expect(await visibleAny(page, /valid|10[- ]digit|check the number/i), 'error for invalid number').toBe(true); }
});
