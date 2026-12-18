// Shared Playwright logic for every screen spec.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page, type BrowserContext } from '@playwright/test';
import { BASE, identity, MODE, SIGNIN_ROUTE } from './identities';
import { byId, type Matcher, type Screen } from './screens';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const SHOTS = MODE === 'real' ? path.join(HERE, '..', 'screenshots', 'real') : path.join(HERE, '..', 'screenshots');
const STATE = path.join(HERE, '..', '.run', 'ui-state');
const API = process.env.API_URL ?? 'http://localhost:4000/v1';
const OTP = process.env.OTP_CODE ?? '123456';
const FORBIDDEN_TEXT = /\bundefined\b|\bNaN\b|\[object Object\]|₹\s*NaN|Invalid Date/;

const toLoc = (page: Page, m: Matcher) => (typeof m === 'string' ? page.getByText(m, { exact: false }) : page.getByText(m));

export async function visibleAny(page: Page, m: Matcher, timeout = 8000) {
  const loc = toLoc(page, m);
  try {
    await expect.poll(async () => {
      const n = await loc.count();
      for (let i = 0; i < Math.min(n, 25); i++) if (await loc.nth(i).isVisible()) return true;
      // fall back to accessible names (buttons with aria-label, inputs with labels)
      const byRole = typeof m === 'string' ? page.getByLabel(m) : page.getByLabel(m);
      const k = await byRole.count();
      for (let i = 0; i < Math.min(k, 10); i++) if (await byRole.nth(i).isVisible()) return true;
      return false;
    }, { timeout }).toBe(true);
    return true;
  } catch { return false; }
}

export async function clickFirst(page: Page, m: Matcher, timeout = 10000) {
  const until = Date.now() + timeout;
  let sawDisabled = false;
  do {
    const candidates = [page.getByRole('button', { name: m }), page.getByRole('link', { name: m }), page.getByRole('tab', { name: m }), page.getByRole('menuitem', { name: m }), toLoc(page, m)];
    for (const c of candidates) {
      const n = await c.count();
      for (let i = 0; i < Math.min(n, 20); i++) {
        const el = c.nth(i);
        if (!(await el.isVisible().catch(() => false))) continue;
        if (!(await el.isEnabled().catch(() => true))) { sawDisabled = true; continue; }
        try { await el.click({ timeout: 5000 }); } catch { await el.click({ timeout: 5000, force: true }); }
        return;
      }
    }
    await page.waitForTimeout(250);
  } while (Date.now() < until);
  throw new Error(sawDisabled ? `control matching ${m} is visible but disabled` : `nothing visible to click matching ${m}`);
}

export async function fillField(page: Page, label: Matcher, value: string) {
  const c = [page.getByLabel(label), page.getByPlaceholder(label), page.getByRole('textbox', { name: label })];
  for (const l of c) if (await l.count()) { await l.first().fill(value); return; }
  throw new Error(`no field labelled ${label}`);
}

/** Generic OTP sign-in that works for web, admin and the Expo web export. */
export async function uiSignIn(page: Page, app: string, target: string) {
  if (MODE === 'real') {
    // Test mode only: clear OTP counters so repeated sign-ins of the same seeded staff number are not refused.
    await fetch(API + '/test/reset-rate-limits', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => null);
  }
  await page.goto(BASE[app] + SIGNIN_ROUTE[app]);
  if (app === 'mobile') {
    // Welcome → Sign in, if the app starts on Welcome
    const gs = page.getByText(/^Get started$/i);
    if (await gs.count().catch(() => 0)) await gs.first().click().catch(() => {});
  }
  const input = page.locator('input[type=tel], input[type=email], input[autocomplete=username], input[autocomplete=tel], input[inputmode=tel], input[inputmode=email]').first();
  const field = (await input.count()) ? input : page.getByLabel(/phone|email|mobile/i).first();
  await field.fill(target);
  await field.press('Enter');
  // Per-number resend window (30 s): wait it out once instead of failing.
  const wait = page.getByText(/wait (\d+)\s*s/i).first();
  if (await wait.isVisible({ timeout: 1200 }).catch(() => false)) {
    const n = Number(((await wait.innerText()).match(/(\d+)\s*s/) ?? [])[1] ?? 30);
    await page.waitForTimeout((n + 1) * 1000);
    await field.press('Enter');
  }
  const send = page.getByRole('button', { name: /send|get code|continue/i });
  await page.waitForTimeout(300);
  if (await send.count() && await send.first().isVisible() && await send.first().isEnabled()) await send.first().click().catch(() => {});
  const single = page.locator('input[autocomplete=one-time-code]');
  const digit1 = page.getByLabel(/Digit 1/i);
  await expect.poll(async () => (await single.count()) + (await digit1.count()), { timeout: 15000, message: 'OTP code input did not appear after sending' }).toBeGreaterThan(0);
  if (await single.count()) await single.first().fill(OTP);
  else { await digit1.first().click(); await page.keyboard.type(OTP, { delay: 40 }); }
  await page.waitForTimeout(600); // some screens auto-submit on the 6th digit
  if (/sign-?in|login|otp/i.test(new URL(page.url()).pathname)) {
    const verify = page.getByRole('button', { name: /verify|sign in|continue|log in|submit/i });
    let clicked = false;
    for (let i = 0; i < (await verify.count()); i++) {
      const b = verify.nth(i);
      if ((await b.isVisible().catch(() => false)) && (await b.isEnabled().catch(() => false))) { await b.click({ timeout: 5000 }).catch(() => {}); clicked = true; break; }
    }
    if (!clicked) await page.keyboard.press('Enter').catch(() => {});
  }
  await expect(page, 'still on sign-in after verifying OTP').not.toHaveURL(/sign-?in|login|otp-/i, { timeout: 15000 });
}

/** Restore cookies + localStorage saved by an earlier spec for the same app/role (refresh tokens rotate, so we re-save after each test). */
async function restore(ctx: BrowserContext, s: Screen) {
  const sf = stateFile(s);
  if (!s.as || !fs.existsSync(sf)) return;
  try {
    const st = JSON.parse(fs.readFileSync(sf, 'utf8'));
    if (st.cookies?.length) await ctx.addCookies(st.cookies);
    const origins = st.origins ?? [];
    await ctx.addInitScript((o: any[]) => {
      if (sessionStorage.getItem('__e2e_restored')) return;
      sessionStorage.setItem('__e2e_restored', '1');
      for (const x of o) if (x.origin === location.origin) for (const kv of x.localStorage) localStorage.setItem(kv.name, kv.value);
    }, origins);
  } catch { /* corrupt state: sign in again */ }
}

async function ensureSignedIn(page: Page, ctx: BrowserContext, s: Screen) {
  if (!s.as) return;
  await restore(ctx, s);
  const target = identity(s.app, s.as);
  await page.goto(BASE[s.app] + s.route);
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(800); // let auth guards redirect
  const signedOut = /sign-?in|login|welcome|otp-/i.test(new URL(page.url()).pathname)
    || (await page.getByText(/Sign in or create an account|^Get started$/i).count()) > 0;
  if (signedOut) {
    await uiSignIn(page, s.app, target);
  }
  void ctx;
}

// Real-API mode: the API does not set the refresh cookie over HTTP (see REPORT), so a reload loses the session.
// Keep one signed-in page per app+role for the whole worker and move between screens with client-side navigation.
const POOL = new Map<string, { context: BrowserContext; page: Page; at: number }>();
async function pooled(browser: import('@playwright/test').Browser, s: Screen) {
  const key = `${s.app}/${s.as}`;
  let e = POOL.get(key);
  // Recycle before the 15-min access token ages out, so a long-lived page never shows a stale-session error.
  if (e && (e.page.isClosed() || Date.now() - e.at > 10 * 60_000)) { await e.context.close().catch(() => {}); POOL.delete(key); e = undefined; }
  if (!e) {
    const context = await browser.newContext({ viewport: s.viewport ?? (s.app === 'mobile' ? { width: 390, height: 844 } : { width: 1280, height: 800 }), locale: 'en-IN', timezoneId: 'Asia/Kolkata' });
    const page = await context.newPage();
    await uiSignIn(page, s.app, identity(s.app, s.as!));
    await page.waitForLoadState('networkidle').catch(() => {});
    e = { context, page, at: Date.now() };
    POOL.set(key, e);
  }
  return e;
}
/** Navigate inside the SPA without a reload (keeps in-memory tokens). */
export async function spaGo(page: Page, url: string) {
  const u = new URL(url);
  if (!page.url().startsWith(u.origin)) { await page.goto(url); return; }
  await page.evaluate((path) => { history.pushState({}, '', path); dispatchEvent(new PopStateEvent('popstate', { state: {} })); }, u.pathname + u.search);
  await page.waitForTimeout(300);
  await page.waitForLoadState('networkidle').catch(() => {});
  if (!page.url().includes(u.pathname)) await page.evaluate((path) => { (window as any).location.hash; history.pushState({}, '', path); dispatchEvent(new PopStateEvent('popstate')); }, u.pathname + u.search);
}

function stateFile(s: Screen) { return path.join(STATE, `${s.app}-${s.as ?? 'anon'}.json`); }

export function screenTest(id: string) {
  const s = byId(id);
  test.describe(`${s.app} ${s.id} ${s.name}`, () => {
    if (s.viewport) test.use({ viewport: s.viewport });
    else if (s.app === 'mobile') test.use({ viewport: { width: 390, height: 844 }, isMobile: false });
    const sf = stateFile(s);

    test(`${s.id} renders required elements`, async ({ page: fixturePage, context: fixtureCtx, browser }) => {
      const usePool = MODE === 'real' && !!s.as;
      const { page, context } = usePool ? await pooled(browser, s) : { page: fixturePage, context: fixtureCtx };
      const go = (url: string) => (usePool ? spaGo(page, url).then(() => null) : page.goto(url));
      if (usePool) { await page.keyboard.press('Escape').catch(() => {}); await page.keyboard.press('Escape').catch(() => {}); } // close dialogs left by the previous test
      const consoleErrors: string[] = [];
      // Known, already-reported dev warning (findings.json: mobile RN-only a11y props on web) is excluded so it does not mask other errors.
      const listeners: Array<[string, any]> = [];
      const on = (ev: string, fn: any) => { page.on(ev as any, fn); listeners.push([ev, fn]); };
      test.info().attach; // keep
      on('console', (m: any) => { if (m.type() === 'error' && !/favicon|DevTools|Download the React|React does not recognize the `%s` prop|Failed to load resource: the server responded with a status of 40[134]/i.test(m.text())) consoleErrors.push(m.text()); });
      on('pageerror', (e: any) => consoleErrors.push(`pageerror: ${e.message}`));
      const failedApi: string[] = [];
      on('response', (r: any) => { if (r.url().startsWith(API) && r.status() >= 500) failedApi.push(`${r.status()} ${r.url()}`); });
      test.info().annotations.push({ type: 'pooled', description: String(usePool) });
      try {
      if (!usePool) await ensureSignedIn(page, context, s);
      const via = (MODE === 'real' && s.viaReal) ? s.viaReal : s.via;
      const resp = await go(BASE[s.app] + (via?.route ?? s.route));
      expect(resp?.status() ?? 200, `HTTP status of ${s.route}`).toBeLessThan(s.id.match(/P06|W99|M35/) ? 500 : 400);
      await page.waitForLoadState('networkidle').catch(() => {});
      if (via) {
        for (const f of via.fill ?? []) await fillField(page, f.label, f.value);
        for (const c of Array.isArray(via.click) ? via.click : [via.click]) {
          if (typeof c === 'object' && c && 'optional' in c) { await clickFirst(page, c.optional, 3000).catch(() => {}); continue; }
          await clickFirst(page, c as Matcher);
          await page.waitForLoadState('networkidle').catch(() => {});
          await page.waitForTimeout(400);
        }
      }

      const missing: string[] = [];
      for (const m of s.see) if (!(await visibleAny(page, m, missing.length ? 2500 : 10000))) missing.push(String(m));

      fs.mkdirSync(path.join(SHOTS, s.app), { recursive: true });
      await page.screenshot({ path: path.join(SHOTS, s.app, `${s.id}.png`), fullPage: true }).catch(() => {});

      const body = await page.locator('body').innerText().catch(() => '');
      const bad = body.match(FORBIDDEN_TEXT)?.[0];
      const h1 = await page.locator('h1, [role=heading][aria-level="1"]').count();

      if (s.as && !usePool) await context.storageState({ path: sf }).catch(() => {});
      expect.soft(missing, `${s.id} ${s.name}: missing required elements at ${page.url()}`).toEqual([]);
      expect.soft(bad, `${s.id}: page shows "${bad}"`).toBeUndefined();
      expect.soft(h1, `${s.id}: no <h1> / level-1 heading`).toBeGreaterThan(0);
      expect.soft(failedApi, `${s.id}: API 5xx`).toEqual([]);
      const isNotFoundScreen = /^(P06|W99|M35)$/.test(s.id);
      expect.soft(consoleErrors.filter((e) => !(isNotFoundScreen && /404/.test(e))).slice(0, 5), `${s.id}: console errors`).toEqual([]);
      if (s.action) {
        const a = s.action;
        for (const f of a.fill ?? []) await fillField(page, f.label, f.value);
        if (a.click) await clickFirst(page, a.click);
        await page.waitForLoadState('networkidle').catch(() => {});
        if (a.expectUrl) await expect(page, `${s.id} action: URL`).toHaveURL(a.expectUrl, { timeout: 10000 });
        const miss2: string[] = [];
        for (const m of a.expectSee ?? []) if (!(await visibleAny(page, m))) miss2.push(String(m));
        await page.screenshot({ path: path.join(SHOTS, s.app, `${s.id}-after-action.png`), fullPage: true }).catch(() => {});
        expect(miss2, `${s.id} main action did not lead to expected content (now at ${page.url()})`).toEqual([]);
        if (s.as && !usePool) await context.storageState({ path: sf }).catch(() => {});
      }
      } finally { for (const [ev, fn] of listeners) page.off(ev as any, fn); }
    });

    if (s.states && MODE === 'real') {
      test(`${s.id} shows loading and error states`, async ({ page }) => {
        // Fresh context + full reload so no cached query data hides the slow/failed request.
        await uiSignIn(page, s.app, identity(s.app, s.as!));
        await page.waitForLoadState('networkidle').catch(() => {});
        let fail = true;
        await page.route((u) => u.toString().startsWith(API) && !/\/auth\/|\/me(\?|$)|\/me\/consents|\/doctor\/me/.test(u.toString()), async (route) => {
          await new Promise((r) => setTimeout(r, 1500));
          if (fail && route.request().method() === 'GET') return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'Simulated outage' } }) });
          return route.continue();
        });
        try {
        await page.goto(BASE[s.app] + s.route);
        const loading = page.locator('[aria-busy=true], [role=progressbar], .skeleton, [data-testid*=skeleton], [data-testid*=loading]').or(page.getByText(/loading/i));
        await expect.poll(async () => loading.count(), { timeout: 1400, message: `${s.id}: no loading indicator during a slow request` }).toBeGreaterThan(0).catch((e) => expect.soft(0, String(e.message).split('\n')[0]).toBeGreaterThan(0));
        const errUi = page.getByText(/went wrong|try again|retry|couldn.t load|could not load|didn.t load|error/i);
        // React Query retries a failed GET a few times before giving up; with the 1.5 s delay that can take ~20 s.
        expect(await visibleAny(page, /went wrong|try again|retry|couldn.t load|could not load|didn.t load/i, 35000), `${s.id}: no error state when API returns 500`).toBe(true);
        await page.screenshot({ path: path.join(SHOTS, s.app, `${s.id}-error.png`), fullPage: true }).catch(() => {});
        fail = false;
        const retry = page.getByRole('button', { name: /try again|retry/i });
        expect.soft(await retry.count(), `${s.id}: error state has no Retry button`).toBeGreaterThan(0);
        } finally { await page.unrouteAll({ behavior: 'ignoreErrors' }); fail = false; }
      });
    }
  });
}

export { test, expect };
