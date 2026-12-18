// Admin console journeys: refund caps by role, settlement approve flow, sidebar gating, CSV export.
import path from 'node:path';
import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { clickFirst, fillField, uiSignIn, visibleAny } from '../../harness';
import { BASE, identity, MODE } from '../../identities';

const SHOTS = path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', '..', 'screenshots', MODE === 'real' ? 'real/flows' : 'flows');
const shot = (p: Page, n: string) => { fs.mkdirSync(SHOTS, { recursive: true }); return p.screenshot({ path: path.join(SHOTS, `${n}.png`), fullPage: true }); };

test('F-A1 support agent cannot refund above ₹2,000', async ({ page }) => {
  await uiSignIn(page, 'admin', identity('admin', 'uh_support'));
  await page.goto(BASE.admin + '/bookings');
  await clickFirst(page, /^Open\b/i);
  await clickFirst(page, /^(Issue |Make a |Partial )?refund(?!s)/i);
  await fillField(page, /Amount|₹/i, '2001');
  await fillField(page, /Reason/i, 'Goodwill').catch(() => {});
  await clickFirst(page, /^Refund|Issue refund|Confirm/i).catch(() => {});
  await shot(page, 'F-A1-refund-cap');
  expect(await visibleAny(page, /2,000|cap|limit|cannot refund more/i), 'cap message for uh_support').toBe(true);
});

test('F-A2 sidebar is narrowed by role', async ({ page }) => {
  await uiSignIn(page, 'admin', identity('admin', 'uh_support'));
  await page.waitForLoadState('networkidle').catch(() => {});
  const nav = page.getByRole('navigation').first();
  await expect(nav).toBeVisible();
  const text = await nav.innerText();
  expect(text).toMatch(/Support/);
  expect(text, 'uh_support must not see Settlements').not.toMatch(/Settlements/);
  expect(text, 'uh_support must not see Users / Settings').not.toMatch(/\bUsers\b|\bSettings\b/);
});

test('F-A3 finance approves then pays a draft settlement', async ({ page }) => {
  await uiSignIn(page, 'admin', identity('admin', 'uh_finance'));
  await page.goto(BASE.admin + '/settlements');
  if (await visibleAny(page, /^Run settlement$|^Run$/i, 2000)) await clickFirst(page, /^Run settlement$|^Run$/i);
  await clickFirst(page, /^Approve$/i);
  if (await visibleAny(page, /Confirm|Are you sure/i, 1500)) await clickFirst(page, /Confirm|Approve|Yes/i);
  expect(await visibleAny(page, /Approved/i, 8000)).toBe(true);
  await clickFirst(page, /^Pay$|Mark paid|Pay out/i);
  if (await visibleAny(page, /Confirm|Are you sure/i, 1500)) await clickFirst(page, /Confirm|Pay|Yes/i);
  expect(await visibleAny(page, /Paid/i, 8000)).toBe(true);
  await shot(page, 'F-A3-settlement-paid');
});

test('F-A4 bookings export CSV downloads a file', async ({ page }) => {
  await uiSignIn(page, 'admin', identity('admin', 'uh_ops'));
  await page.goto(BASE.admin + '/bookings');
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), clickFirst(page, /Export CSV/i)]);
  const p = await dl.path();
  const head = fs.readFileSync(p!, 'utf8').split('\n')[0];
  expect(head).toMatch(/,/);
  expect(head.toLowerCase()).toMatch(/code|id/);
});
