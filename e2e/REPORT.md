# Urban Health Next — E2E report

Generated 2026-12-18T14:41:14.250Z by `e2e/run-all.sh`.

## Triage (real API run)

### Real bugs still open

- HIGH services/api/src/app.ts:50 — @fastify/cors is registered without `methods`, so preflight allows only GET,HEAD,POST. Every browser PATCH/PUT/DELETE from web, admin and mobile web is blocked (curl -X OPTIONS /v1/me with Access-Control-Request-Method: PATCH shows access-control-allow-methods: GET,HEAD,POST). Breaks: mobile profile setup (PATCH /me; F-M1 shows 'Check your connection'), edit profile, diet preferences (PUT /diet/preferences; M30 'Update my plan' does nothing), family/address edit and delete, consents; web schedule save (PUT), provider/lab-test edit (PATCH), staff/leave delete; admin partner go-live/pause (PATCH), settings (PUT), users (PATCH). Fix: methods: ['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS'] plus a test that preflights each method.
- MED apps/mobile/src/api/adapt.ts:80 + services/api GET /bookings (list DTO): the list has no prescriptionId and the mobile adapter hard-codes hasPrescription: false, so 'View prescription' never appears in My bookings → Past (M21, MyBookings design). The booking detail shows it correctly. Fix side: API adds prescriptionId (or hasPrescription) to the list DTO; mobile uses it.
- LOW apps/admin forbidden page ('Not available for your role'): no <h1> (A14).
- LOW (suspected) apps/web doctor Consult 'Patient brief' shows 'Visit: New patient' for Ravi Kumar, whose history lists earlier visits with the same doctor.

### Fixed since the previous report (verified this run)

- Refresh cookie over HTTP; TRUST_PROXY; /admin/settings super-only (S96); bot hands >₹500 refunds to a person (S101); unknown-order webhook 200 (S73); test clock/job hooks (S07, S31, S70, S71, S74, S75, S76 now run and pass); all web/admin/mobile client calls match API routes (contract-diff: 0 misses); desk Calendar/Patients/Billing; aria-busy loading states; admin tiles, invite and summary; mobile language names and nested buttons.

### Not bugs: time-of-day test data

- F-W3 (lab assigns collector) and W18 (dietitian consult form): at about 19:00–21:00 IST the seed has no assignable home collection or dietitian consult left today. scripts/ui-today.ts seeds clinic visits for today before each UI pass, but the lab has no home slots left and the dietitian's schedule can't be widened without moving booking D0084 (409, correctly refused). These pass in mock mode and before ~18:00 IST.
- The 'mock mode' line in the summary is from the 16:27 mock run and is stale. This evening's runs were real-API only, as requested.

### Open test-script issue (mine)

- F-W2 (doctor writes prescription in the web consult screen): the medicine-name field ends up empty at 'Sign and send' even though the test filled it (it looks like an autocomplete that clears unselected text), so the save never happens. Not confirmed as an app bug. API scenario S20b covers the same doctor start → prescription → complete path and passes.

### Test-script bugs fixed during this run

- States checks used cached data from pooled pages (now a fresh context and full reload; mobile retries need up to 35 s). Pooled pages leaked open dialogs into the next test (Escape before each). Mobile real-mode paths now pick upcoming bookings and tomorrow's slots. F-W1 now ticks 'I have received'. F-M1 now uses date format DD-MM-YYYY. S20b: TDS is booked at settlement, not at capture. S31: the patient joins the waiting room before the doctor-late job. S120/S96: partner actions need a reason. S82: rate-limit reset between sign-in batches. contract-diff now expands routes registered in for-loops.

## Environment

| Component | Status |
|---|---|
| db | up (DATABASE_URL=postgresql://uh@127.0.0.1:54329/uh REDIS_URL=redis://127.0.0.1:63790) |
| migrate | ok |
| seed | ok |
| api | up at http://localhost:4010/v1 |
| web (real) | up at http://localhost:5273/ |
| admin (real) | up at http://localhost:5274/ |
| site (real) | up at http://localhost:4421/ |
| mobile (real) | up at http://localhost:8181/ |
| ui real (pass 1) | exit 1 (log e2e/.run/ui-real-1.log) |
| ui real (pass 2) | exit 1 (log e2e/.run/ui-real-2.log) |

## Summary

- Screens defined: **86** (SCREENS.md) · UI specs: mock 93, real 93
- Screens (mock mode): passed 28 · failed 53 · skipped 0 · notrun 5
- Screens (real API): passed 70 · failed 11 · skipped 0 · notrun 5
- Scenarios defined: **85** (SCENARIOS.md) · API tests run: 119 (passed 118, failed 0, skipped 1)
- Scenarios: passed 79 · failed 0 · skipped 1 · notrun 5
- Pass 1 — API tests: 118 passed, 0 failed, 1 skipped of 119
- Pass 2 — API tests: 118 passed, 0 failed, 1 skipped of 119
- Pass 1 — real-API UI (screens + journeys): 78 passed, 15 failed
- Pass 2 — real-API UI (screens + journeys): 78 passed, 15 failed
- Flaky (differ between passes): scenarios none; UI none

## Static cross-lane checks

API registers 171 routes. Client calls with **no matching API route** (`scripts/contract-diff.mjs`):

| App | Call | File |
|---|---|---|

Request-shape and other findings (`e2e/findings.json`):

| App | Sev | Where | What |
|---|---|---|---|

## Screens

Screenshots: `e2e/screenshots/<app>/<ID>.png` (mock) and `e2e/screenshots/real/<app>/<ID>.png`.

| ID | Screen | Route | Mock | Real API (pass 1 / 2) | First failure |
|---|---|---|---|---|---|
| M01 | Welcome (`Welcome`) | `/welcome` | FAIL | PASS / PASS | Error: M01: console errors expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 4 - Array [] + Array [ + "React does not recognize the `%s` prop on a DOM element. If you intentionally want it to appear in the DOM as a custom attribute, spell it as lowercase `%s` instead. If you accidentally passed it from a parent component, remove it from the DOM element. accessibilityE |
| M02 | Sign in (`SignIn`) | `/sign-in` | FAIL | PASS / PASS | Error: M02: console errors expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 4 - Array [] + Array [ + "React does not recognize the `%s` prop on a DOM element. If you intentionally want it to appear in the DOM as a custom attribute, spell it as lowercase `%s` instead. If you accidentally passed it from a parent component, remove it from the DOM element. accessibilityE |
| M03 | OTP via WhatsApp (`OtpWhatsApp`) | `/otp-whatsapp` | FAIL | PASS / PASS | Error: M03 OTP via WhatsApp: missing required elements at http://localhost:8181/sign-in expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 6 - Array [] + Array [ + "/Check WhatsApp/i", + "/Digit 1/i", + "/Change number/i", + "/Verify and continue/i", + ] 137 \| 138 \| if (s.as) await context.storageState({ path: sf }).catch(() => {}); > 139 \| expect.soft(missing, `${s |
| M04 | OTP via email (`OtpEmail`) | `/otp-email` | FAIL | PASS / PASS | Error: M04: console errors expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 4 - Array [] + Array [ + "React does not recognize the `%s` prop on a DOM element. If you intentionally want it to appear in the DOM as a custom attribute, spell it as lowercase `%s` instead. If you accidentally passed it from a parent component, remove it from the DOM element. accessibilityE |
| M05 | Profile setup (`ProfileSetup`) | `/profile-setup` | FAIL | PASS / PASS | Test timeout of 90000ms exceeded. |
| M06 | Home (`BookHome`) | `/(tabs)` → `/` | FAIL | PASS / PASS | Error: M06 Home: missing required elements at http://localhost:8181/welcome expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 9 - Array [] + Array [ + "/Good (morning\|afternoon\|evening)/i", + "/Search/i", + "/Dietitian/i", + "/reports/i", + "/Specialit\|Specialt/i", + "/Bookings/i", + "/Profile/i", + ] 137 \| 138 \| if (s.as) await context.storageState({ path: sf }) |
| M07 | Search / Find a doctor (`DoctorSearch`) | `/search?type=doctor` (also lab, diet, all) | FAIL | FAIL / FAIL | Error: M07: no error state when API returns 500 expect(locator).toBeVisible() failed Locator: getByText(/went wrong\|try again\|retry\|couldn.t load\|could not load\|didn.t load\|error/i).first() Expected: visible Received: hidden Timeout: 35000ms Call log: - M07: no error state when API returns 500 getByText(/went wrong\|try again\|retry\|couldn.t load\|could not load\|didn.t load\|error/i).first |
| M08 | Doctor / dietitian profile + slots (`DoctorProfile`) | `/provider/[id]` | FAIL | PASS / PASS | Error: nothing visible to click matching /^Book$/i 37 \| for (let i = 0; i < n; i++) if (await c.nth(i).isVisible()) { await c.nth(i).click(); return; } 38 \| } > 39 \| throw new Error(`nothing visible to click matching ${m}`); \| ^ 40 \| } 41 \| 42 \| export async function fillField(page: Page, label: Matcher, value: string) { at clickFirst (/home/claude/urbanhealth/next/e2e/ui/harness.ts:39:9) a |
| M09 | Review and pay (`BookReview`) | `/book/review` | FAIL | FAIL / FAIL | Error: control matching /^\d{1,2}:\d{2}( ?[AP]M)?$/i is visible but disabled 48 \| await page.waitForTimeout(250); 49 \| } while (Date.now() < until); > 50 \| throw new Error(sawDisabled ? `control matching ${m} is visible but disabled` : `nothing visible to click matching ${m}`); \| ^ 51 \| } 52 \| 53 \| export async function fillField(page: Page, label: Matcher, value: string) { at clickFirst (/ |
| M10 | Payment status | `/book/pay/[id]` (or sheet) | NOT RUN | NOT RUN / NOT RUN |  |
| M11 | Booking confirmed (`BookConfirmed`) | `/book/confirmed` | FAIL | FAIL / FAIL | Error: control matching /^\d{1,2}:\d{2}( ?[AP]M)?$/i is visible but disabled 48 \| await page.waitForTimeout(250); 49 \| } while (Date.now() < until); > 50 \| throw new Error(sawDisabled ? `control matching ${m} is visible but disabled` : `nothing visible to click matching ${m}`); \| ^ 51 \| } 52 \| 53 \| export async function fillField(page: Page, label: Matcher, value: string) { at clickFirst (/ |
| M12 | My bookings (`MyBookings`) | `/(tabs)/bookings` | FAIL | PASS / PASS | Error: M12 My bookings: missing required elements at http://localhost:8181/welcome expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 6 - Array [] + Array [ + "/My bookings/i", + "/Upcoming/i", + "/Past/i", + "/Cancelled/i", + ] 137 \| 138 \| if (s.as) await context.storageState({ path: sf }).catch(() => {}); > 139 \| expect.soft(missing, `${s.id} ${s.name}: missing re |
| M13 | Booking detail (`BookingDetail`) | `/booking/[id]` | FAIL | FAIL / FAIL | Error: M13 Booking detail: missing required elements at http://localhost:8181/booking/smh5r7xgajtta4ikctuqg4ir expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 4 - Array [] + Array [ + "/Reschedule/i", + "/Cancel/i", + ] 209 \| 210 \| if (s.as && !usePool) await context.storageState({ path: sf }).catch(() => {}); > 211 \| expect.soft(missing, `${s.id} ${s.name}: miss |
| M14 | Reschedule or cancel (`BookCancel`) | `/booking/[id]/cancel` | FAIL | PASS / PASS | Error: nothing visible to click matching /Clinic visit\|Video call/i 37 \| for (let i = 0; i < n; i++) if (await c.nth(i).isVisible()) { await c.nth(i).click(); return; } 38 \| } > 39 \| throw new Error(`nothing visible to click matching ${m}`); \| ^ 40 \| } 41 \| 42 \| export async function fillField(page: Page, label: Matcher, value: string) { at clickFirst (/home/claude/urbanhealth/next/e2e/ui/ |
| M15 | Video waiting room (`VideoConsult`) | `/booking/[id]/video` | FAIL | PASS / PASS | Error: nothing visible to click matching /Video call/i 37 \| for (let i = 0; i < n; i++) if (await c.nth(i).isVisible()) { await c.nth(i).click(); return; } 38 \| } > 39 \| throw new Error(`nothing visible to click matching ${m}`); \| ^ 40 \| } 41 \| 42 \| export async function fillField(page: Page, label: Matcher, value: string) { at clickFirst (/home/claude/urbanhealth/next/e2e/ui/harness.ts:39: |
| M16 | In call | `/bookings/[id]/call` | NOT RUN | NOT RUN / NOT RUN |  |
| M17 | Lab tests at home (`LabBook`) | `/lab` | FAIL | FAIL / FAIL | Error: M17: no error state when API returns 500 expect(locator).toBeVisible() failed Locator: getByText(/went wrong\|try again\|retry\|couldn.t load\|could not load\|didn.t load\|error/i).first() Expected: visible Received: hidden Timeout: 35000ms Call log: - M17: no error state when API returns 500 getByText(/went wrong\|try again\|retry\|couldn.t load\|could not load\|didn.t load\|error/i).first |
| M18 | Lab test detail | `/labs/tests/[id]` | FAIL | PASS / PASS | Error: nothing visible to click matching /Full body\|Thyroid\|Diabetes\|CBC/i 37 \| for (let i = 0; i < n; i++) if (await c.nth(i).isVisible()) { await c.nth(i).click(); return; } 38 \| } > 39 \| throw new Error(`nothing visible to click matching ${m}`); \| ^ 40 \| } 41 \| 42 \| export async function fillField(page: Page, label: Matcher, value: string) { at clickFirst (/home/claude/urbanhealth/nex |
| M19 | Lab tracking (`LabTracking`) | `/booking/[id]` (lab) | FAIL | PASS / PASS | Error: nothing visible to click matching /Home collection/i 37 \| for (let i = 0; i < n; i++) if (await c.nth(i).isVisible()) { await c.nth(i).click(); return; } 38 \| } > 39 \| throw new Error(`nothing visible to click matching ${m}`); \| ^ 40 \| } 41 \| 42 \| export async function fillField(page: Page, label: Matcher, value: string) { at clickFirst (/home/claude/urbanhealth/next/e2e/ui/harness.t |
| M20 | Reports (`Reports`) | `/(tabs)/reports` | FAIL | PASS / PASS | Test timeout of 90000ms exceeded. |
| M21 | Prescription (`Prescription`) | `/prescription/[id]` | FAIL | FAIL / FAIL | Error: nothing visible to click matching /View prescription/i 48 \| await page.waitForTimeout(250); 49 \| } while (Date.now() < until); > 50 \| throw new Error(sawDisabled ? `control matching ${m} is visible but disabled` : `nothing visible to click matching ${m}`); \| ^ 51 \| } 52 \| 53 \| export async function fillField(page: Page, label: Matcher, value: string) { at clickFirst (/home/claude/urb |
| M22 | Diet plan view (from dietitian) | `/diet-plans/[id]` | NOT RUN | NOT RUN / NOT RUN |  |
| M23 | Notifications (`Notifications`) | `/notifications` | FAIL | FAIL / FAIL | Error: control matching /Mark all read/i is visible but disabled 48 \| await page.waitForTimeout(250); 49 \| } while (Date.now() < until); > 50 \| throw new Error(sawDisabled ? `control matching ${m} is visible but disabled` : `nothing visible to click matching ${m}`); \| ^ 51 \| } 52 \| 53 \| export async function fillField(page: Page, label: Matcher, value: string) { at clickFirst (/home/claude/ |
| M24 | Profile (`Profile`) | `/(tabs)/profile` | FAIL | PASS / PASS | Error: M24 Profile: missing required elements at http://localhost:8181/welcome expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 11 - Array [] + Array [ + "/Profile/i", + "/Family members/i", + "/Saved addresses/i", + "/Share reports with my doctors/i", + "/Updates on WhatsApp/i", + "/Language/i", + "/Help and support/i", + "/Delete account/i", + "/Log out/i", + ] 137 |
| M25 | Edit profile | `/profile/edit` | FAIL | PASS / PASS | Test timeout of 90000ms exceeded. |
| M26 | Family members | `/profile/family` (+ `/new`, `/[id]`) | FAIL | PASS / PASS | Error: M26 Family members: missing required elements at http://localhost:8181/welcome expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 4 - Array [] + Array [ + "/Family/i", + "/Add/i", + ] 137 \| 138 \| if (s.as) await context.storageState({ path: sf }).catch(() => {}); > 139 \| expect.soft(missing, `${s.id} ${s.name}: missing required elements at ${page.url()}`).toE |
| M27 | Saved addresses | `/profile/addresses` (+ form) | FAIL | PASS / PASS | Test timeout of 90000ms exceeded. |
| M28 | Delete account | `/profile/delete` | FAIL | PASS / PASS | Test timeout of 90000ms exceeded. |
| M29 | Support chat (`SupportChat`) | `/support` (`?bookingId=`) | FAIL | PASS / PASS | Error: M29 Support chat: missing required elements at http://localhost:8181/welcome expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 6 - Array [] + Array [ + "/assistant/i", + "/can't give medical advice\|cannot give medical advice\|not give medical advice/i", + "/Talk to a person/i", + "/Message/i", + ] 137 \| 138 \| if (s.as) await context.storageState({ path: sf } |
| M30 | Diet setup (`V2Diet`) | `/diet/preferences` | FAIL | FAIL / FAIL | Error: M30 main action did not lead to expected content (now at http://localhost:8181/diet/preferences) expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 3 - Array [] + Array [ + "/Your week of food\|Breakfast/i", + ] 224 \| const miss2: string[] = []; 225 \| for (const m of a.expectSee ?? []) if (!(await visibleAny(page, m))) miss2.push(String(m)); > 226 \| await pag |
| M31 | Diet plan with videos (`V2DietPlan`) | `/diet` (tab) | FAIL | PASS / PASS | Error: M31 Diet plan: missing required elements at http://localhost:8181/welcome expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 8 - Array [] + Array [ + "/Mon/i", + "/Sun/i", + "/Breakfast/i", + "/Lunch/i", + "/Dinner/i", + "/Talk to a dietitian/i", + ] 137 \| 138 \| if (s.as) await context.storageState({ path: sf }).catch(() => {}); > 139 \| expect.soft(missing, ` |
| M32 | Diet video (`V2DietVideo`) | `/diet/video/[id]` | FAIL | PASS / PASS | Error: M32 Diet video: missing required elements at http://localhost:8181/welcome expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 3 - Array [] + Array [ + "/Book a dietitian/i", + ] 137 \| 138 \| if (s.as) await context.storageState({ path: sf }).catch(() => {}); > 139 \| expect.soft(missing, `${s.id} ${s.name}: missing required elements at ${page.url()}`).toEqual([ |
| M33 | Rate visit | `/bookings/[id]/review` | FAIL | PASS / PASS | Error: nothing visible to click matching /Rate\|Review/i 37 \| for (let i = 0; i < n; i++) if (await c.nth(i).isVisible()) { await c.nth(i).click(); return; } 38 \| } > 39 \| throw new Error(`nothing visible to click matching ${m}`); \| ^ 40 \| } 41 \| 42 \| export async function fillField(page: Page, label: Matcher, value: string) { at clickFirst (/home/claude/urbanhealth/next/e2e/ui/harness.ts:3 |
| M34 | Help / Privacy / Terms / Language | `/profile/legal`, `/profile/language` | FAIL | PASS / PASS | Error: M34: console errors expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 7 - Array [] + Array [ + "React does not recognize the `%s` prop on a DOM element. If you intentionally want it to appear in the DOM as a custom attribute, spell it as lowercase `%s` instead. If you accidentally passed it from a parent component, remove it from the DOM element. accessibilityE |
| M35 | Global: offline / session expired / 404 | any | FAIL | PASS / PASS | Error: M35: console errors expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 4 - Array [] + Array [ + "React does not recognize the `%s` prop on a DOM element. If you intentionally want it to appear in the DOM as a custom attribute, spell it as lowercase `%s` instead. If you accidentally passed it from a parent component, remove it from the DOM element. accessibilityE |
| W01 | Staff sign in | `/login` | PASS | PASS / PASS |  |
| W02 | Forbidden | `/403` | FAIL | PASS / PASS | Error: W02 Forbidden: missing required elements at http://localhost:5273/hospital/payouts expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 3 - Array [] + Array [ + "/don't have access\|not allowed\|forbidden\|no access/i", + ] 137 \| 138 \| if (s.as) await context.storageState({ path: sf }).catch(() => {}); > 139 \| expect.soft(missing, `${s.id} ${s.name}: missing re |
| W03 | Hospital dashboard (`HospitalAdmin`) | `/hospital` | PASS | PASS / PASS |  |
| W04 | Onboarding wizard (`HospitalSignup`) | `/hospital/onboarding/:step` (1–6) | PASS | PASS / PASS |  |
| W05 | Doctors list | `/hospital/doctors` | PASS | PASS / PASS |  |
| W06 | Add / edit doctor | `/hospital/doctors/new`, `/hospital/doctors/:id` | PASS | PASS / PASS |  |
| W07 | Schedule (`HospitalSchedule`) | `/hospital/doctors/:id/schedule` | PASS | PASS / PASS |  |
| W08 | Lab tests catalogue | `/hospital/lab-tests` | PASS | PASS / PASS |  |
| W09 | Staff and access | `/hospital/staff` | PASS | PASS / PASS |  |
| W10 | Hospital bookings | `/hospital/bookings` | PASS | PASS / PASS |  |
| W11 | Payouts | `/hospital/payouts` | FAIL | PASS / PASS | Error: W11 Payouts: missing required elements at http://localhost:5273/hospital/payouts expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 3 - Array [] + Array [ + "/Net\|net/i", + ] 137 \| 138 \| if (s.as) await context.storageState({ path: sf }).catch(() => {}); > 139 \| expect.soft(missing, `${s.id} ${s.name}: missing required elements at ${page.url()}`).toEqual([]) |
| W12 | Settlement statement | `/hospital/payouts/:id` | FAIL | PASS / PASS | Error: nothing visible to click matching /statement\|View\|Download/i 37 \| for (let i = 0; i < n; i++) if (await c.nth(i).isVisible()) { await c.nth(i).click(); return; } 38 \| } > 39 \| throw new Error(`nothing visible to click matching ${m}`); \| ^ 40 \| } 41 \| 42 \| export async function fillField(page: Page, label: Matcher, value: string) { at clickFirst (/home/claude/urbanhealth/next/e2e/ui |
| W13 | Front desk today (`V2Reception`) | `/desk` | PASS | PASS / PASS |  |
| W14 | Walk-in dialog | `/desk` (dialog) | FAIL | FAIL / FAIL | Error: W14 Walk-in dialog: missing required elements at http://localhost:5273/desk expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 3 - Array [] + Array [ + "/Phone\|phone\|Mobile/i", + ] 209 \| 210 \| if (s.as && !usePool) await context.storageState({ path: sf }).catch(() => {}); > 211 \| expect.soft(missing, `${s.id} ${s.name}: missing required elements at ${page.u |
| W15 | Desk calendar / patients / billing | `/desk/calendar`, `/desk/patients`, `/desk/billing` | FAIL | PASS / PASS | Error: W15 Desk calendar: missing required elements at http://localhost:5273/desk/calendar expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 4 - Array [] + Array [ + "/Calendar/i", + "/Mon\|Today/i", + ] 137 \| 138 \| if (s.as) await context.storageState({ path: sf }).catch(() => {}); > 139 \| expect.soft(missing, `${s.id} ${s.name}: missing required elements at ${pag |
| W16 | Doctor today (`V2Doctor`) | `/doctor` | FAIL | PASS / PASS | Error: W16 Doctor today: missing required elements at http://localhost:5273/doctor expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 3 - Array [] + Array [ + "/Start consult\|History/i", + ] 137 \| 138 \| if (s.as) await context.storageState({ path: sf }).catch(() => {}); > 139 \| expect.soft(missing, `${s.id} ${s.name}: missing required elements at ${page.url()}`).to |
| W17 | Consult + prescription | `/doctor/bookings/:id` | PASS | PASS / PASS |  |
| W18 | Diet plan form (dietitian) | `/doctor/bookings/:id` (dietitian) | FAIL | FAIL / FAIL | Error: nothing visible to click matching /Start consult\|Open consult\|Start call\|^\d{1,2}:\d{2} (AM\|PM)$/i 48 \| await page.waitForTimeout(250); 49 \| } while (Date.now() < until); > 50 \| throw new Error(sawDisabled ? `control matching ${m} is visible but disabled` : `nothing visible to click matching ${m}`); \| ^ 51 \| } 52 \| 53 \| export async function fillField(page: Page, label: Matcher,  |
| W19 | Doctor video room | `/doctor/bookings/:id/video` | NOT RUN | NOT RUN / NOT RUN |  |
| W20 | Doctor leave | `/doctor/leave` | FAIL | PASS / PASS | Error: W20 Doctor leave: missing required elements at http://localhost:5273/doctor/leave expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 4 - Array [] + Array [ + "/From/i", + "/Reason/i", + ] 137 \| 138 \| if (s.as) await context.storageState({ path: sf }).catch(() => {}); > 139 \| expect.soft(missing, `${s.id} ${s.name}: missing required elements at ${page.url()}`) |
| W21 | Lab bookings | `/lab` | PASS | PASS / PASS |  |
| W99 | Not found | `/no-such-page` | PASS | PASS / PASS |  |
| W22 | Collector today (`V2Lab`) | `/lab/collector` | PASS | PASS / PASS |  |
| A01 | Admin sign in | `/login` | PASS | PASS / PASS |  |
| A02 | Live operations (`AdminOps`) | `/` or `/live` | FAIL | PASS / PASS | Error: still on sign-in after verifying OTP expect(page).not.toHaveURL(expected) failed Expected pattern: not /sign-?in\|login/i Received string: "http://localhost:5274/sign-in" Timeout: 15000ms Call log: - still on sign-in after verifying OTP with timeout 15000ms 33 × locator resolved to <html lang="en">…</html> - unexpected value "http://localhost:5274/sign-in" 73 \| const verify = page.getByRol |
| A03 | Bookings (`AdminBookings`) | `/bookings` | FAIL | PASS / PASS | Error: still on sign-in after verifying OTP expect(page).not.toHaveURL(expected) failed Expected pattern: not /sign-?in\|login/i Received string: "http://localhost:5274/sign-in" Timeout: 15000ms Call log: - still on sign-in after verifying OTP with timeout 15000ms 34 × locator resolved to <html lang="en">…</html> - unexpected value "http://localhost:5274/sign-in" 73 \| const verify = page.getByRol |
| A04 | Booking detail (`AdminOrder`, adapted) | `/bookings/:id` | FAIL | PASS / PASS | Error: still on sign-in after verifying OTP expect(page).not.toHaveURL(expected) failed Expected pattern: not /sign-?in\|login/i Received string: "http://localhost:5274/sign-in" Timeout: 15000ms Call log: - still on sign-in after verifying OTP with timeout 15000ms 33 × locator resolved to <html lang="en">…</html> - unexpected value "http://localhost:5274/sign-in" 73 \| const verify = page.getByRol |
| A05 | Support escalations (`AdminSupport`) | `/support` | FAIL | PASS / PASS | Error: still on sign-in after verifying OTP expect(page).not.toHaveURL(expected) failed Expected pattern: not /sign-?in\|login/i Received string: "http://localhost:5274/sign-in" Timeout: 15000ms Call log: - still on sign-in after verifying OTP with timeout 15000ms 33 × locator resolved to <html lang="en">…</html> - unexpected value "http://localhost:5274/sign-in" 73 \| const verify = page.getByRol |
| A06 | Partners pipeline (`AdminPartners`) | `/partners` | FAIL | PASS / PASS | Error: still on sign-in after verifying OTP expect(page).not.toHaveURL(expected) failed Expected pattern: not /sign-?in\|login/i Received string: "http://localhost:5274/sign-in" Timeout: 15000ms Call log: - still on sign-in after verifying OTP with timeout 15000ms 33 × locator resolved to <html lang="en">…</html> - unexpected value "http://localhost:5274/sign-in" 73 \| const verify = page.getByRol |
| A07 | Partner detail | `/partners/:id` | FAIL | PASS / PASS | Error: still on sign-in after verifying OTP expect(page).not.toHaveURL(expected) failed Expected pattern: not /sign-?in\|login/i Received string: "http://localhost:5274/sign-in" Timeout: 15000ms Call log: - still on sign-in after verifying OTP with timeout 15000ms 33 × locator resolved to <html lang="en">…</html> - unexpected value "http://localhost:5274/sign-in" 73 \| const verify = page.getByRol |
| A08 | Settlements (`AdminSettlements`) | `/settlements` | FAIL | PASS / PASS | Error: still on sign-in after verifying OTP expect(page).not.toHaveURL(expected) failed Expected pattern: not /sign-?in\|login/i Received string: "http://localhost:5274/sign-in" Timeout: 15000ms Call log: - still on sign-in after verifying OTP with timeout 15000ms 33 × locator resolved to <html lang="en">…</html> - unexpected value "http://localhost:5274/sign-in" 73 \| const verify = page.getByRol |
| A09 | Refunds | `/refunds` | FAIL | PASS / PASS | Error: still on sign-in after verifying OTP expect(page).not.toHaveURL(expected) failed Expected pattern: not /sign-?in\|login/i Received string: "http://localhost:5274/sign-in" Timeout: 15000ms Call log: - still on sign-in after verifying OTP with timeout 15000ms 33 × locator resolved to <html lang="en">…</html> - unexpected value "http://localhost:5274/sign-in" 73 \| const verify = page.getByRol |
| A10 | Diet library | `/diet` | FAIL | PASS / PASS | Error: still on sign-in after verifying OTP expect(page).not.toHaveURL(expected) failed Expected pattern: not /sign-?in\|login/i Received string: "http://localhost:5274/sign-in" Timeout: 15000ms Call log: - still on sign-in after verifying OTP with timeout 15000ms 33 × locator resolved to <html lang="en">…</html> - unexpected value "http://localhost:5274/sign-in" 73 \| const verify = page.getByRol |
| A11 | Admin users (uh_super) | `/users` | FAIL | PASS / PASS | Error: still on sign-in after verifying OTP expect(page).not.toHaveURL(expected) failed Expected pattern: not /sign-?in\|login/i Received string: "http://localhost:5274/sign-in" Timeout: 15000ms Call log: - still on sign-in after verifying OTP with timeout 15000ms 33 × locator resolved to <html lang="en">…</html> - unexpected value "http://localhost:5274/sign-in" 73 \| const verify = page.getByRol |
| A12 | Settings (uh_super) | `/settings` | FAIL | PASS / PASS | Error: still on sign-in after verifying OTP expect(page).not.toHaveURL(expected) failed Expected pattern: not /sign-?in\|login/i Received string: "http://localhost:5274/sign-in" Timeout: 15000ms Call log: - still on sign-in after verifying OTP with timeout 15000ms 33 × locator resolved to <html lang="en">…</html> - unexpected value "http://localhost:5274/sign-in" 73 \| const verify = page.getByRol |
| A13 | Audit log | `/audit` | FAIL | PASS / PASS | Error: still on sign-in after verifying OTP expect(page).not.toHaveURL(expected) failed Expected pattern: not /sign-?in\|login/i Received string: "http://localhost:5274/sign-in" Timeout: 15000ms Call log: - still on sign-in after verifying OTP with timeout 15000ms 33 × locator resolved to <html lang="en">…</html> - unexpected value "http://localhost:5274/sign-in" 73 \| const verify = page.getByRol |
| A14 | Role gating | — | FAIL | FAIL / FAIL | Error: A14: no <h1> / level-1 heading expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 211 \| expect.soft(missing, `${s.id} ${s.name}: missing required elements at ${page.url()}`).toEqual([]); 212 \| expect.soft(bad, `${s.id}: page shows "${bad}"`).toBeUndefined(); > 213 \| expect.soft(h1, `${s.id}: no <h1> / level-1 heading`).toBeGreaterThan(0); \| ^ 214 \| expect.soft(failedA |
| P01 | Home (`Website`) | `/` | PASS | PASS / PASS |  |
| P02 | Mobile layout | `/` @ 390 px | PASS | PASS / PASS |  |
| P03 | For partners / join | `/partners` | PASS | PASS / PASS |  |
| P04 | About | `/about` | PASS | PASS / PASS |  |
| P04b | Contact | `/contact` | PASS | PASS / PASS |  |
| P05 | Privacy | `/privacy` | PASS | PASS / PASS |  |
| P05b | Terms | `/terms` | PASS | PASS / PASS |  |
| P05c | Refund and cancellation policy | `/refund-policy` | PASS | PASS / PASS |  |
| P08 | Doctors | `/doctors` | PASS | PASS / PASS |  |
| P09 | Lab tests | `/lab-tests` | PASS | PASS / PASS |  |
| P10 | Diet | `/diet` | PASS | PASS / PASS |  |
| P11 | Help / FAQ | `/help` | PASS | PASS / PASS |  |
| P06 | 404 | `/does-not-exist` | PASS | PASS / PASS |  |
| P07 | SEO basics | all | NOT RUN | NOT RUN / NOT RUN |  |

## Cross-screen journeys (ui/flows)

| Journey | Mock | Real API | First failure |
|---|---|---|---|
| F-A1 support agent cannot refund above ₹2,000 | FAIL | PASS / PASS | Error: still on sign-in after verifying OTP expect(page).not.toHaveURL(expected) failed Expected pattern: not /sign-?in\|login/i Received string: "http://localhost:5274/sign-in" Timeout: 15000ms Call log: - still on sign-in after verifying OTP with timeout 15000ms 33 × locator resolved to <html lang="en">…</html> - unexpected value "http://localhost:5274/sign-in" at harness.ts:75 73 \| const verif |
| F-A2 sidebar is narrowed by role | FAIL | PASS / PASS | Error: still on sign-in after verifying OTP expect(page).not.toHaveURL(expected) failed Expected pattern: not /sign-?in\|login/i Received string: "http://localhost:5274/sign-in" Timeout: 15000ms Call log: - still on sign-in after verifying OTP with timeout 15000ms 33 × locator resolved to <html lang="en">…</html> - unexpected value "http://localhost:5274/sign-in" at harness.ts:75 73 \| const verif |
| F-A3 finance approves then pays a draft settlement | FAIL | PASS / PASS | Error: still on sign-in after verifying OTP expect(page).not.toHaveURL(expected) failed Expected pattern: not /sign-?in\|login/i Received string: "http://localhost:5274/sign-in" Timeout: 15000ms Call log: - still on sign-in after verifying OTP with timeout 15000ms 33 × locator resolved to <html lang="en">…</html> - unexpected value "http://localhost:5274/sign-in" at harness.ts:75 73 \| const verif |
| F-A4 bookings export CSV downloads a file | FAIL | PASS / PASS | Error: still on sign-in after verifying OTP expect(page).not.toHaveURL(expected) failed Expected pattern: not /sign-?in\|login/i Received string: "http://localhost:5274/sign-in" Timeout: 15000ms Call log: - still on sign-in after verifying OTP with timeout 15000ms 33 × locator resolved to <html lang="en">…</html> - unexpected value "http://localhost:5274/sign-in" at harness.ts:75 73 \| const verif |
| F-M1 new customer signs in, sets up profile, books pay-at-clinic, then cancels with refund preview | FAIL | FAIL / FAIL | Error: Home (M06) after profile setup expect(received).toBe(expected) // Object.is equality Expected: true Received: false 21 \| await clickFirst(page, /^Female$/i).catch(() => {}); 22 \| await clickFirst(page, /^Continue$/i); > 23 \| expect(await visibleAny(page, /Good (morning\|afternoon\|evening)/i), 'Home (M06) after profile setup').toBe(true); \| ^ 24 \| await step('02-home'); 25 \| 26 \| awa |
| F-M2 sign-in validation: short number keeps Send disabled or shows an error | PASS | PASS / PASS |  |
| F-M3 booking detail renders every reachable status | SKIP | PASS / PASS |  |
| F-W1 front desk checks in the next patient (pay-at-clinic collects payment) | FAIL | FAIL / FAIL | Error: Waiting now increases after a check-in expect(received).toBeGreaterThan(expected) Expected: > 4 Received: 4 30 \| expect(await visibleAny(page, /token\|Checked in\|checked in/i), 'token / checked-in feedback').toBe(true); 31 \| const after = await num(page, /Waiting now/i); > 32 \| if (!Number.isNaN(before)) expect(after, 'Waiting now increases after a check-in').toBeGreaterThan(before); \| |
| F-W2 doctor starts a consult, writes a prescription and completes | FAIL | FAIL / FAIL | Error: completion feedback expect(received).toBe(expected) // Object.is equality Expected: true Received: false 45 \| await clickFirst(page, /Complete\|Finish\|Save and complete/i); 46 \| if (await visibleAny(page, /Are you sure\|Confirm/i, 2000)) await clickFirst(page, /Complete\|Confirm\|Yes/i); > 47 \| expect(await visibleAny(page, /Completed\|Done\|sent to the patient\|prescription saved/i, 10 |
| F-W3 lab staff assigns a collector | FAIL | FAIL / FAIL | Error: nothing visible to click matching /Assign collector/i at harness.ts:50 48 \| await page.waitForTimeout(250); 49 \| } while (Date.now() < until); > 50 \| throw new Error(sawDisabled ? `control matching ${m} is visible but disabled` : `nothing visible to click matching ${m}`); \| ^ 51 \| } 52 \| 53 \| export async function fillField(page: Page, label: Matcher, value: string) { at clickFirst ( |
| F-W4 leave over booked slots warns with the affected bookings | FAIL | PASS / PASS | Error: nothing visible to click matching /Leave or holiday/i at harness.ts:39 37 \| for (let i = 0; i < n; i++) if (await c.nth(i).isVisible()) { await c.nth(i).click(); return; } 38 \| } > 39 \| throw new Error(`nothing visible to click matching ${m}`); \| ^ 40 \| } 41 \| 42 \| export async function fillField(page: Page, label: Matcher, value: string) { at clickFirst (/home/claude/urbanhealth/nex |
| F-W5 front desk cannot open hospital payouts | FAIL | PASS / PASS | Error: expect(received).toBe(expected) // Object.is equality Expected: true Received: false 75 \| await uiSignIn(page, 'web', identity('web', 'front_desk')); 76 \| await page.goto(BASE.web + '/hospital/payouts'); > 77 \| expect(await visibleAny(page, /don't have access\|not allowed\|forbidden\|no access/i)).toBe(true); \| ^ 78 \| expect(await visibleAny(page, /Next payout\|Commission/i, 1500)).toB |

## Scenarios

| ID | Scenario | Result (pass 1 / 2) | Tests | First failure |
|---|---|---|---|---|
| S01 | New customer, WhatsApp OTP | PASS / PASS | 1 |  |
| S02 | WhatsApp fails → email fallback | PASS / PASS | 1 |  |
| S03 | Profile setup | PASS / PASS | 1 |  |
| S04 | Returning customer | PASS / PASS | 1 |  |
| S05 | Wrong code / lockout | PASS / PASS | 1 |  |
| S06 | Resend limits | PASS / PASS | 3 |  |
| S07 | Code expiry ⏱ | PASS / PASS | 1 |  |
| S08 | Refresh rotation and logout | PASS / PASS | 1 |  |
| S09 | Staff sign in by email and phone | PASS / PASS | 10 |  |
| S10 | Account deletion | PASS / PASS | 1 |  |
| S11 | Unauthenticated access | PASS / PASS | 8 |  |
| S12 | Validation | PASS / PASS | 5 |  |
| S13 | Home | PASS / PASS | 1 |  |
| S14 | Search doctors/labs/diet/all with filters q, specialty, mode, gender, language, feeMax, availableToday, sort, lat/lng | PASS / PASS | 11 |  |
| S15 | Provider profile + slots | PASS / PASS | 1 |  |
| S16 | Lab tests + slots | PASS / PASS | 2 |  |
| S20 | Online pay → check-in → prescription → payout | PASS / PASS | 2 |  |
| S21 | Pay at clinic | PASS / PASS | 1 |  |
| S22 | Pay at clinic not allowed for video/lab | PASS / PASS | 1 |  |
| S23 | Booking for a family member | PASS / PASS | 2 |  |
| S24 | Idempotency | PASS / PASS | 1 |  |
| S25 | Quote = booking | NOT RUN / NOT RUN | 0 |  |
| S30 | Video happy path | PASS / PASS | 1 |  |
| S31 | Doctor late 15 min ⏱ | PASS / PASS | 1 |  |
| S32 | Video token access | PASS / PASS | 1 |  |
| S40 | Home collection to report | PASS / PASS | 1 |  |
| S41 | Lab visit flow | PASS / PASS | 1 |  |
| S42 | Sample rejected → free recollection | PASS / PASS | 1 |  |
| S43 | Collector scope | PASS / PASS | 1 |  |
| S44 | Illegal lab moves | PASS / PASS | 1 |  |
| S50 | Patient cancels 5 h before (online) | PASS / PASS | 1 |  |
| S51 | Patient cancels 2 h before | PASS / PASS | 1 |  |
| S52 | Patient cancels 30 min before | PASS / PASS | 1 |  |
| S53 | Preview does not cancel | NOT RUN / NOT RUN | 0 |  |
| S54 | Clinic cancels | PASS / PASS | 2 |  |
| S55 | 3 clinic cancels in 7 days → review flag | PASS / PASS | 1 |  |
| S56 | Pay-at-clinic cancel | PASS / PASS | 1 |  |
| S57 | Cancel twice / cancel completed | PASS / PASS | 1 |  |
| S60 | Leave over booked slots | PASS / PASS | 1 |  |
| S61 | Schedule change over booked slots | PASS / PASS | 1 |  |
| S62 | Doctor own leave | PASS / PASS | 1 |  |
| S63 | Customer reschedule (clinic) | PASS / PASS | 1 |  |
| S64 | Video/lab: one free reschedule, not within 2 h | PASS / PASS | 1 |  |
| S65 | Desk reschedule | PASS / PASS | 1 |  |
| S70 | No-show sweep ⏱ | PASS / PASS | 2 |  |
| S71 | Payment expiry ⏱ | PASS / PASS | 1 |  |
| S72 | Payment failure | PASS / PASS | 1 |  |
| S73 | Webhook signature | PASS / PASS | 1 |  |
| S74 | Reminders ⏱ | PASS / PASS | 1 |  |
| S75 | Follow-up due ⏱ | PASS / PASS | 1 |  |
| S76 | Weekly settlement ⏱ | PASS / PASS | 1 |  |
| S80 | Free follow-up within 7 days | PASS / PASS | 1 |  |
| S81 | Not free for another patient / another provider / after 7 days ⏱ | NOT RUN / NOT RUN | 0 |  |
| S82 | Double-booking race | PASS / PASS | 2 |  |
| S83 | Slot disappears after booking | NOT RUN / NOT RUN | 0 |  |
| S90 | hospital_admin of H2 reads H1 | PASS / PASS | 2 |  |
| S91 | front_desk of H2 | PASS / PASS | 1 |  |
| S92 | doctor | PASS / PASS | 1 |  |
| S93 | lab_staff / collector of H2 | PASS / PASS | 1 |  |
| S94 | customer A reads B | PASS / PASS | 1 |  |
| S95 | Partner roles on admin routes | PASS / PASS | 7 |  |
| S96 | Admin sub-role gates | PASS / PASS | 1 |  |
| S97 | Role cannot make wrong transitions | PASS / PASS | 1 |  |
| S98 | Share consent off | PASS / PASS | 1 |  |
| S100 | Bot refund under ₹500 by policy | PASS / PASS | 1 |  |
| S101 | Bot refuses over ₹500 → handoff | PASS / PASS | 1 |  |
| S102 | "Talk to a person" | PASS / PASS | 1 |  |
| S103 | No medical advice | PASS / PASS | 1 |  |
| S104 | Support agent cap ₹2,000 | PASS / PASS | 1 |  |
| S105 | Refund cannot exceed paid | NOT RUN / NOT RUN | 0 |  |
| S110 | Run | PASS / PASS | 1 |  |
| S111 | Approve → pay | PASS / PASS | 1 |  |
| S112 | Hold | PASS / PASS | 1 |  |
| S113 | Statement CSV | PASS / PASS | 1 |  |
| S114 | Only completed/report_ready money settles | PASS / PASS | 1 |  |
| S120 | Onboarding → review → live | PASS / PASS | 1 |  |
| S121 | Go live blocked | PASS / PASS | 1 |  |
| S122 | Pause | PASS / PASS | 1 |  |
| S123 | Non-ops cannot approve | PASS / PASS | 1 |  |
| S130 | Health | PASS / PASS | 1 |  |
| S131 | OpenAPI | PASS / PASS | 1 |  |
| S132 | Error shape + CORS + helmet | PASS / PASS | 1 |  |
| S133 | Rate limit `/auth/*` 20/min/IP | SKIP / SKIP | 1 |  |
| S134 | Audit | PASS / PASS | 1 |  |
| S135 | PII | PASS / PASS | 1 |  |
