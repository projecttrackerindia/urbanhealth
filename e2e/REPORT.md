# Urban Health Next — E2E report

Generated 2026-12-18T12:47:01.378Z by `e2e/run-all.sh`.

## Triage (real API run)

### Real bugs — API (services/api)

- HIGH auth: POST /v1/auth/otp/verify and /auth/refresh send no Set-Cookie: uh_refresh over real HTTP (curl -i shows none; the API's own inject test passes). Web and admin lose the session on every reload or new tab (contract §3). This also caused most real-mode UI failures (see infra cascade).
- HIGH security: app.ts trustProxy: true unconditionally, so any client can spoof X-Forwarded-For and bypass the per-IP OTP limit and the /auth rate limit. Trust only the load balancer hop.
- MED S96: GET /admin/settings returns 200 to uh_support, uh_ops and uh_finance; contract says settings are uh_super only.
- MED S101: support bot (SUPPORT_BOT=fake) answers 'There is no refund on this booking yet' to a ₹1,519 refund demand and stays in 'bot'. Refunds above ₹500 must go to waiting_human (§6).
- MED no test-only clock/job hooks (e.g. POST /v1/test/clock, POST /v1/test/jobs/:name): S07, S31, S70, S71, S74, S75, S76 (OTP expiry, doctor-late auto-cancel, no-show sweep, payment expiry, reminders, follow-up, weekly settlement) are skipped.
- LOW S73: a correctly signed Razorpay webhook for an unknown order returns 404, so Razorpay will keep retrying. Return 2xx and ignore it.
- LOW per-IP OTP limit (now 30 codes/hour/IP) can still lock out users behind carrier NAT (Jio/Airtel CGNAT) at scale. Product decision.

### Frontend ↔ API contract mismatches (static check, real API)

- web → API: hospital.putSchedule sends {blocks}, API ScheduleBody wants {week} (saving a schedule → 400). Fix side: web.
- web → API: desk.checkIn sends paidAtClinic {amountPaise, method}, API CheckInBody wants boolean. Fix side: web (or extend API to record the method).
- web → API: hospital.saveStep sends {data, submit}, API parses the step object directly. Fix side: web.
- web → API: POST /hospital/documents/presign doesn't exist (API: POST /uploads/presign {purpose:'partner_document'}); PATCH /hospital/staff/:id doesn't exist (API: POST /hospital/staff/:id/disable|enable); GET /hospital/providers/:id/leave doesn't exist (API has no leave list route). Fix side: web for the first two; the API needs a leave list route.
- admin → API: partner review calls /admin/partners/:id/documents/:docId/verify|reject, /go-live, /pause, /clear-review; API has POST /documents/:docId {status} and PATCH /admin/partners/:id {action}. Support reply calls /threads/:id/messages; API route is /threads/:id/reply. Fix side: admin (the lead says alignment is in progress).
- mobile → API: TestPaymentCompleteReq.outcome 'success'|'failure' vs API 'captured'|'failed' (response is {ok,paymentId,bookingStatus}, not {booking}); NewThreadReq {body} vs API SupportThreadBody {message}. Fix side: mobile.

### Real bugs / gaps — frontends

- mobile MED: nested <button> inside <button> (hydration error) on Bookings, Booking detail, Cancel, Video and Notifications cards.
- mobile LOW: provider languages shown as raw codes ('en, kn, te') in search results.
- mobile LOW (dev only): react-native-svg WebShape passes accessibilityElementsHidden/importantForAccessibility to the DOM.
- all apps LOW: in real mode, no accessible loading indicator (aria-busy / progressbar / skeleton marker) during a slow request on W05, W07, W09, W11, W16, W21, W22, A08, A09, A11, A13, M06, M17. Error states render correctly.
- web: no desk Calendar/Patients/Billing screens (V2Reception nav). W15 is missing.
- web: walk-in dialog in real mode has no Phone field (W13/W14). The desk consent flow is being changed now, so re-run after that lands.
- admin: Bookings has no 'No-shows today / Cancelled' tiles (AdminBookings mockup); no '+ Invite partner' (and no API route for it); a support thread in real mode has no 'Summary from the Claude agent'; the 'Not available for your role' page has no <h1>.

### Test-infrastructure notes (not app bugs)

- Real-mode UI cascade: because of the missing refresh cookie, each test must sign in again. Playwright restarts the worker after every failure, so sessions are lost and the seeded staff numbers hit the OTP limit (5 codes/hour/number). About 45 of the 68 real-mode UI failures say 'OTP code input did not appear'. These are not screen bugs. After the cookie fix, run: npx tsx scripts/make-ui-identities.ts (creates a rotating identity pool), then UI_MODE=real npx playwright test.
- Prisma blocks 'migrate reset' from an AI agent without the user's consent, so run-all now uses migrate deploy + seed against its own database (uh_e2e, ports 4010/5273/5274/4421/8181).
- The mock-mode column below is from the first mock run (16:27), before the harness fixes. Later mock re-runs on debug ports: web+admin 35/45 passed, mobile web export 30/34 passed; the site passed 13/13. The remaining mock failures are the gaps listed above.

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
| ui real run | exit 1 (log e2e/.run/ui-real.log) |

## Summary

- Screens defined: **86** (SCREENS.md) · UI specs: mock 93, real 93
- Screens (mock mode): passed 28 · failed 53 · skipped 0 · notrun 5
- Screens (real API): passed 27 · failed 54 · skipped 0 · notrun 5
- Scenarios defined: **85** (SCENARIOS.md) · API tests run: 117 (passed 107, failed 3, skipped 7)
- Scenarios: passed 70 · failed 3 · skipped 6 · notrun 6

## Static cross-lane checks

API registers 156 routes. Client calls with **no matching API route** (`scripts/contract-diff.mjs`):

| App | Call | File |
|---|---|---|
| admin | `POST /admin/support/threads/:p/messages` | apps/admin/src/api/endpoints.ts |
| admin | `POST /admin/partners/:p/documents/:p/verify` | apps/admin/src/api/endpoints.ts |
| admin | `POST /admin/partners/:p/documents/:p/reject` | apps/admin/src/api/endpoints.ts |
| admin | `POST /admin/partners/:p/go-live` | apps/admin/src/api/endpoints.ts |
| admin | `POST /admin/partners/:p/pause` | apps/admin/src/api/endpoints.ts |
| admin | `POST /admin/partners/:p/clear-review` | apps/admin/src/api/endpoints.ts |

Request-shape and other findings (`e2e/findings.json`):

| App | Sev | Where | What |
|---|---|---|---|
| web | high | apps/web/src/api/endpoints.ts hospital.putSchedule | Sends { blocks: [...] }; API ScheduleBody expects { week: [...] } (packages/shared/src/api.ts:137). Saving any schedule fails 400. |
| web | high | apps/web/src/api/endpoints.ts desk.checkIn | Sends paidAtClinic: { amountPaise, method }; API CheckInBody has paidAtClinic: boolean (api.ts:148). Pay-at-clinic check-in fails 400. |
| web | high | apps/web/src/api/endpoints.ts hospital.saveStep | Sends { data, submit } to PUT /hospital/onboarding/:step; API parses the step object directly (OnboardingStep1..6). Every onboarding step fails validation. |
| web | high | apps/web/src/api/endpoints.ts hospital.presignDocument | POST /hospital/documents/presign does not exist; API has POST /uploads/presign { purpose: 'partner_document', contentType, fileName }. |
| web | med | apps/web/src/api/endpoints.ts hospital.setStaffStatus | PATCH /hospital/staff/:id does not exist; API has POST /hospital/staff/:id/disable and /enable. |
| web | med | apps/web/src/api/endpoints.ts hospital.leaves | GET /hospital/providers/:id/leave does not exist in the API (only POST and DELETE /leave/:leaveId); the leave list on Schedule cannot load. |
| web | low | apps/web/src/api/endpoints.ts desk.walkIn | name is optional in the web client; API WalkInBody requires name (api.ts:147). |
| admin | high | apps/admin/src/api/endpoints.ts partners.* | Calls POST /admin/partners/:id/documents/:docId/verify\|reject, POST /go-live, /pause, /clear-review; API has POST /admin/partners/:id/documents/:docId { status: verified\|rejected, note } and PATCH /admin/partners/:id { action: go_live\|pause\|resume\|reject\|clear_review_flag, commissionBps }. Partner review and go-live cannot work against the real API. |
| admin | high | apps/admin/src/api/endpoints.ts support.reply | POST /admin/support/threads/:id/messages does not exist; API route is POST /admin/support/threads/:id/reply. |
| mobile | high | apps/mobile/src/api/types.ts TestPaymentCompleteReq | Sends outcome 'success' \| 'failure'; API PaymentTestCompleteBody expects 'captured' \| 'failed' and returns { ok, paymentId, bookingStatus }, not { booking }. Test-mode payment fails 400. |
| mobile | high | apps/mobile/src/api/types.ts NewThreadReq | Creates a support thread with { bookingId, body }; API SupportThreadBody requires message (api.ts:109). Starting a chat fails 400. |
| mobile | low | apps/mobile (web build), every screen | Console: React does not recognize the accessibilityElementsHidden / importantForAccessibility props on a DOM element — React Native-only a11y props are passed through to DOM nodes on web. Strip them for Platform.OS === 'web' (or use aria-hidden). Source: react-native-svg WebShape (seen in Expo dev builds; production export unaffected). |
| api | high | services/api (no test hooks) | No test-only clock or job trigger (e.g. POST /v1/test/clock, POST /v1/test/jobs/:name). Scenarios S07, S31, S70, S71, S74, S75, S76 (OTP expiry, doctor-late auto-cancel, no-show sweep, payment expiry, reminders, follow-up, weekly settlement) cannot be tested end to end. |
| api | med | services/api/src/routes (desk) | No front-desk cancel route under /desk; front desk must use POST /hospital/bookings/:id/cancel (allowed for front_desk). Contract §7 does not name a clinic-cancel route; document it. |
| design | med | design/OtpWhatsApp, BookReview, BookCancel, BookConfirmed | Copy contradicts contract: OTP valid 10 min (contract 5), free cancellation up to 2 h (contract: 100% ≥4 h, 50% 1–4 h, 0 <1 h), reminder 2 h before (contract 24 h and 1 h). Apps must use the contract numbers. |
| mobile | med | apps/mobile booking list/detail cards (web) | Console: '<button> cannot be a descendant of <button>' (hydration error) on Bookings, Booking detail, Cancel, Video, Notifications — a Pressable card contains Pressable buttons. Breaks keyboard/screen-reader use and can mis-route clicks. |

## Screens

Screenshots: `e2e/screenshots/<app>/<ID>.png` (mock) and `e2e/screenshots/real/<app>/<ID>.png`.

| ID | Screen | Route | Mock | Real API | First failure |
|---|---|---|---|---|---|
| M01 | Welcome (`Welcome`) | `/welcome` | FAIL | PASS | Error: M01: console errors expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 4 - Array [] + Array [ + "React does not recognize the `%s` prop on a DOM element. If you intentionally want it to appear in the DOM as a custom attribute, spell it as lowercase `%s` instead. If you accidentally passed it from a parent component, remove it from the DOM element. accessibilityE |
| M02 | Sign in (`SignIn`) | `/sign-in` | FAIL | PASS | Error: M02: console errors expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 4 - Array [] + Array [ + "React does not recognize the `%s` prop on a DOM element. If you intentionally want it to appear in the DOM as a custom attribute, spell it as lowercase `%s` instead. If you accidentally passed it from a parent component, remove it from the DOM element. accessibilityE |
| M03 | OTP via WhatsApp (`OtpWhatsApp`) | `/otp-whatsapp` | FAIL | PASS | Error: M03 OTP via WhatsApp: missing required elements at http://localhost:8181/sign-in expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 6 - Array [] + Array [ + "/Check WhatsApp/i", + "/Digit 1/i", + "/Change number/i", + "/Verify and continue/i", + ] 137 \| 138 \| if (s.as) await context.storageState({ path: sf }).catch(() => {}); > 139 \| expect.soft(missing, `${s |
| M04 | OTP via email (`OtpEmail`) | `/otp-email` | FAIL | PASS | Error: M04: console errors expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 4 - Array [] + Array [ + "React does not recognize the `%s` prop on a DOM element. If you intentionally want it to appear in the DOM as a custom attribute, spell it as lowercase `%s` instead. If you accidentally passed it from a parent component, remove it from the DOM element. accessibilityE |
| M05 | Profile setup (`ProfileSetup`) | `/profile-setup` | FAIL | PASS | Test timeout of 90000ms exceeded. |
| M06 | Home (`BookHome`) | `/(tabs)` → `/` | FAIL | FAIL | Error: M06: no loading indicator during a slow request expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 235 \| await spaGo(page, BASE[s.app] + s.route); 236 \| const loading = page.locator('[aria-busy=true], [role=progressbar], .skeleton, [data-testid*=skeleton], [data-testid*=loading]').or(page.getByText(/loading/i)); > 237 \| expect.soft(await loading.count(), `${s.id}: no lo |
| M07 | Search / Find a doctor (`DoctorSearch`) | `/search?type=doctor` (also lab, diet, all) | FAIL | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| M08 | Doctor / dietitian profile + slots (`DoctorProfile`) | `/provider/[id]` | FAIL | FAIL | Error: nothing visible to click matching /^Book$/i 48 \| await page.waitForTimeout(250); 49 \| } while (Date.now() < until); > 50 \| throw new Error(sawDisabled ? `control matching ${m} is visible but disabled` : `nothing visible to click matching ${m}`); \| ^ 51 \| } 52 \| 53 \| export async function fillField(page: Page, label: Matcher, value: string) { at clickFirst (/home/claude/urbanhealth/ne |
| M09 | Review and pay (`BookReview`) | `/book/review` | FAIL | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| M10 | Payment status | `/book/pay/[id]` (or sheet) | NOT RUN | NOT RUN |  |
| M11 | Booking confirmed (`BookConfirmed`) | `/book/confirmed` | FAIL | FAIL | Error: control matching /^\d{1,2}:\d{2}( ?[AP]M)?$/i is visible but disabled 48 \| await page.waitForTimeout(250); 49 \| } while (Date.now() < until); > 50 \| throw new Error(sawDisabled ? `control matching ${m} is visible but disabled` : `nothing visible to click matching ${m}`); \| ^ 51 \| } 52 \| 53 \| export async function fillField(page: Page, label: Matcher, value: string) { at clickFirst (/ |
| M12 | My bookings (`MyBookings`) | `/(tabs)/bookings` | FAIL | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| M13 | Booking detail (`BookingDetail`) | `/booking/[id]` | FAIL | FAIL | Error: nothing visible to click matching /Clinic visit/i 48 \| await page.waitForTimeout(250); 49 \| } while (Date.now() < until); > 50 \| throw new Error(sawDisabled ? `control matching ${m} is visible but disabled` : `nothing visible to click matching ${m}`); \| ^ 51 \| } 52 \| 53 \| export async function fillField(page: Page, label: Matcher, value: string) { at clickFirst (/home/claude/urbanhea |
| M14 | Reschedule or cancel (`BookCancel`) | `/booking/[id]/cancel` | FAIL | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| M15 | Video waiting room (`VideoConsult`) | `/booking/[id]/video` | FAIL | PASS | Error: nothing visible to click matching /Video call/i 37 \| for (let i = 0; i < n; i++) if (await c.nth(i).isVisible()) { await c.nth(i).click(); return; } 38 \| } > 39 \| throw new Error(`nothing visible to click matching ${m}`); \| ^ 40 \| } 41 \| 42 \| export async function fillField(page: Page, label: Matcher, value: string) { at clickFirst (/home/claude/urbanhealth/next/e2e/ui/harness.ts:39: |
| M16 | In call | `/bookings/[id]/call` | NOT RUN | NOT RUN |  |
| M17 | Lab tests at home (`LabBook`) | `/lab` | FAIL | FAIL | Error: M17: no loading indicator during a slow request expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 235 \| await spaGo(page, BASE[s.app] + s.route); 236 \| const loading = page.locator('[aria-busy=true], [role=progressbar], .skeleton, [data-testid*=skeleton], [data-testid*=loading]').or(page.getByText(/loading/i)); > 237 \| expect.soft(await loading.count(), `${s.id}: no lo |
| M18 | Lab test detail | `/labs/tests/[id]` | FAIL | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| M19 | Lab tracking (`LabTracking`) | `/booking/[id]` (lab) | FAIL | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| M20 | Reports (`Reports`) | `/(tabs)/reports` | FAIL | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| M21 | Prescription (`Prescription`) | `/prescription/[id]` | FAIL | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| M22 | Diet plan view (from dietitian) | `/diet-plans/[id]` | NOT RUN | NOT RUN |  |
| M23 | Notifications (`Notifications`) | `/notifications` | FAIL | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| M24 | Profile (`Profile`) | `/(tabs)/profile` | FAIL | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| M25 | Edit profile | `/profile/edit` | FAIL | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| M26 | Family members | `/profile/family` (+ `/new`, `/[id]`) | FAIL | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| M27 | Saved addresses | `/profile/addresses` (+ form) | FAIL | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| M28 | Delete account | `/profile/delete` | FAIL | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| M29 | Support chat (`SupportChat`) | `/support` (`?bookingId=`) | FAIL | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| M30 | Diet setup (`V2Diet`) | `/diet/preferences` | FAIL | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| M31 | Diet plan with videos (`V2DietPlan`) | `/diet` (tab) | FAIL | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| M32 | Diet video (`V2DietVideo`) | `/diet/video/[id]` | FAIL | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| M33 | Rate visit | `/bookings/[id]/review` | FAIL | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| M34 | Help / Privacy / Terms / Language | `/profile/legal`, `/profile/language` | FAIL | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| M35 | Global: offline / session expired / 404 | any | FAIL | PASS | Error: M35: console errors expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 4 - Array [] + Array [ + "React does not recognize the `%s` prop on a DOM element. If you intentionally want it to appear in the DOM as a custom attribute, spell it as lowercase `%s` instead. If you accidentally passed it from a parent component, remove it from the DOM element. accessibilityE |
| W01 | Staff sign in | `/login` | PASS | PASS |  |
| W02 | Forbidden | `/403` | FAIL | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| W03 | Hospital dashboard (`HospitalAdmin`) | `/hospital` | PASS | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| W04 | Onboarding wizard (`HospitalSignup`) | `/hospital/onboarding/:step` (1–6) | PASS | PASS |  |
| W05 | Doctors list | `/hospital/doctors` | PASS | FAIL | Error: W05: no loading indicator during a slow request expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 235 \| await spaGo(page, BASE[s.app] + s.route); 236 \| const loading = page.locator('[aria-busy=true], [role=progressbar], .skeleton, [data-testid*=skeleton], [data-testid*=loading]').or(page.getByText(/loading/i)); > 237 \| expect.soft(await loading.count(), `${s.id}: no lo |
| W06 | Add / edit doctor | `/hospital/doctors/new`, `/hospital/doctors/:id` | PASS | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| W07 | Schedule (`HospitalSchedule`) | `/hospital/doctors/:id/schedule` | PASS | FAIL | Error: W07: no loading indicator during a slow request expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 235 \| await spaGo(page, BASE[s.app] + s.route); 236 \| const loading = page.locator('[aria-busy=true], [role=progressbar], .skeleton, [data-testid*=skeleton], [data-testid*=loading]').or(page.getByText(/loading/i)); > 237 \| expect.soft(await loading.count(), `${s.id}: no lo |
| W08 | Lab tests catalogue | `/hospital/lab-tests` | PASS | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| W09 | Staff and access | `/hospital/staff` | PASS | FAIL | Error: W09: no loading indicator during a slow request expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 235 \| await spaGo(page, BASE[s.app] + s.route); 236 \| const loading = page.locator('[aria-busy=true], [role=progressbar], .skeleton, [data-testid*=skeleton], [data-testid*=loading]').or(page.getByText(/loading/i)); > 237 \| expect.soft(await loading.count(), `${s.id}: no lo |
| W10 | Hospital bookings | `/hospital/bookings` | PASS | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| W11 | Payouts | `/hospital/payouts` | FAIL | FAIL | Error: W11: no loading indicator during a slow request expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 235 \| await spaGo(page, BASE[s.app] + s.route); 236 \| const loading = page.locator('[aria-busy=true], [role=progressbar], .skeleton, [data-testid*=skeleton], [data-testid*=loading]').or(page.getByText(/loading/i)); > 237 \| expect.soft(await loading.count(), `${s.id}: no lo |
| W12 | Settlement statement | `/hospital/payouts/:id` | FAIL | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| W13 | Front desk today (`V2Reception`) | `/desk` | PASS | FAIL | Error: W13 Front desk today: missing required elements at http://localhost:5273/desk expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 3 - Array [] + Array [ + "/Check in/i", + ] 201 \| 202 \| if (s.as && !usePool) await context.storageState({ path: sf }).catch(() => {}); > 203 \| expect.soft(missing, `${s.id} ${s.name}: missing required elements at ${page.url()}`).to |
| W14 | Walk-in dialog | `/desk` (dialog) | FAIL | FAIL | Error: W14 Walk-in dialog: missing required elements at http://localhost:5273/desk expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 3 - Array [] + Array [ + "/Phone\|phone/i", + ] 201 \| 202 \| if (s.as && !usePool) await context.storageState({ path: sf }).catch(() => {}); > 203 \| expect.soft(missing, `${s.id} ${s.name}: missing required elements at ${page.url()}`). |
| W15 | Desk calendar / patients / billing | `/desk/calendar`, `/desk/patients`, `/desk/billing` | FAIL | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| W16 | Doctor today (`V2Doctor`) | `/doctor` | FAIL | FAIL | Error: W16: no loading indicator during a slow request expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 235 \| await spaGo(page, BASE[s.app] + s.route); 236 \| const loading = page.locator('[aria-busy=true], [role=progressbar], .skeleton, [data-testid*=skeleton], [data-testid*=loading]').or(page.getByText(/loading/i)); > 237 \| expect.soft(await loading.count(), `${s.id}: no lo |
| W17 | Consult + prescription | `/doctor/bookings/:id` | PASS | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| W18 | Diet plan form (dietitian) | `/doctor/bookings/:id` (dietitian) | FAIL | FAIL | Error: nothing visible to click matching /Start consult\|Open consult\|Start call\|^\d{1,2}:\d{2} (AM\|PM)$/i 48 \| await page.waitForTimeout(250); 49 \| } while (Date.now() < until); > 50 \| throw new Error(sawDisabled ? `control matching ${m} is visible but disabled` : `nothing visible to click matching ${m}`); \| ^ 51 \| } 52 \| 53 \| export async function fillField(page: Page, label: Matcher,  |
| W19 | Doctor video room | `/doctor/bookings/:id/video` | NOT RUN | NOT RUN |  |
| W20 | Doctor leave | `/doctor/leave` | FAIL | PASS | Error: W20 Doctor leave: missing required elements at http://localhost:5273/doctor/leave expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 4 - Array [] + Array [ + "/From/i", + "/Reason/i", + ] 137 \| 138 \| if (s.as) await context.storageState({ path: sf }).catch(() => {}); > 139 \| expect.soft(missing, `${s.id} ${s.name}: missing required elements at ${page.url()}`) |
| W21 | Lab bookings | `/lab` | PASS | FAIL | Error: W21: no loading indicator during a slow request expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 235 \| await spaGo(page, BASE[s.app] + s.route); 236 \| const loading = page.locator('[aria-busy=true], [role=progressbar], .skeleton, [data-testid*=skeleton], [data-testid*=loading]').or(page.getByText(/loading/i)); > 237 \| expect.soft(await loading.count(), `${s.id}: no lo |
| W99 | Not found | `/no-such-page` | PASS | PASS |  |
| W22 | Collector today (`V2Lab`) | `/lab/collector` | PASS | FAIL | Error: W22: no loading indicator during a slow request expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 235 \| await spaGo(page, BASE[s.app] + s.route); 236 \| const loading = page.locator('[aria-busy=true], [role=progressbar], .skeleton, [data-testid*=skeleton], [data-testid*=loading]').or(page.getByText(/loading/i)); > 237 \| expect.soft(await loading.count(), `${s.id}: no lo |
| A01 | Admin sign in | `/login` | PASS | PASS |  |
| A02 | Live operations (`AdminOps`) | `/` or `/live` | FAIL | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| A03 | Bookings (`AdminBookings`) | `/bookings` | FAIL | FAIL | Error: A03 Bookings: missing required elements at http://localhost:5274/bookings expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 3 - Array [] + Array [ + "/No-shows/i", + ] 201 \| 202 \| if (s.as && !usePool) await context.storageState({ path: sf }).catch(() => {}); > 203 \| expect.soft(missing, `${s.id} ${s.name}: missing required elements at ${page.url()}`).toEqua |
| A04 | Booking detail (`AdminOrder`, adapted) | `/bookings/:id` | FAIL | PASS | Error: still on sign-in after verifying OTP expect(page).not.toHaveURL(expected) failed Expected pattern: not /sign-?in\|login/i Received string: "http://localhost:5274/sign-in" Timeout: 15000ms Call log: - still on sign-in after verifying OTP with timeout 15000ms 33 × locator resolved to <html lang="en">…</html> - unexpected value "http://localhost:5274/sign-in" 73 \| const verify = page.getByRol |
| A05 | Support escalations (`AdminSupport`) | `/support` | FAIL | FAIL | Error: A05 Support escalations: missing required elements at http://localhost:5274/support?thread=lw04qv70cxm4a18hz2dqi9n7 expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 3 - Array [] + Array [ + "/Summary\|summary/i", + ] 201 \| 202 \| if (s.as && !usePool) await context.storageState({ path: sf }).catch(() => {}); > 203 \| expect.soft(missing, `${s.id} ${s.name}: m |
| A06 | Partners pipeline (`AdminPartners`) | `/partners` | FAIL | FAIL | Error: A06 Partners pipeline: missing required elements at http://localhost:5274/partners expect(received).toEqual(expected) // deep equality - Expected - 1 + Received + 3 - Array [] + Array [ + "/Invite partner/i", + ] 201 \| 202 \| if (s.as && !usePool) await context.storageState({ path: sf }).catch(() => {}); > 203 \| expect.soft(missing, `${s.id} ${s.name}: missing required elements at ${page. |
| A07 | Partner detail | `/partners/:id` | FAIL | PASS | Error: still on sign-in after verifying OTP expect(page).not.toHaveURL(expected) failed Expected pattern: not /sign-?in\|login/i Received string: "http://localhost:5274/sign-in" Timeout: 15000ms Call log: - still on sign-in after verifying OTP with timeout 15000ms 33 × locator resolved to <html lang="en">…</html> - unexpected value "http://localhost:5274/sign-in" 73 \| const verify = page.getByRol |
| A08 | Settlements (`AdminSettlements`) | `/settlements` | FAIL | FAIL | Error: A08: no loading indicator during a slow request expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 235 \| await spaGo(page, BASE[s.app] + s.route); 236 \| const loading = page.locator('[aria-busy=true], [role=progressbar], .skeleton, [data-testid*=skeleton], [data-testid*=loading]').or(page.getByText(/loading/i)); > 237 \| expect.soft(await loading.count(), `${s.id}: no lo |
| A09 | Refunds | `/refunds` | FAIL | FAIL | Error: A09: no loading indicator during a slow request expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 235 \| await spaGo(page, BASE[s.app] + s.route); 236 \| const loading = page.locator('[aria-busy=true], [role=progressbar], .skeleton, [data-testid*=skeleton], [data-testid*=loading]').or(page.getByText(/loading/i)); > 237 \| expect.soft(await loading.count(), `${s.id}: no lo |
| A10 | Diet library | `/diet` | FAIL | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| A11 | Admin users (uh_super) | `/users` | FAIL | FAIL | Error: A11: no loading indicator during a slow request expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 235 \| await spaGo(page, BASE[s.app] + s.route); 236 \| const loading = page.locator('[aria-busy=true], [role=progressbar], .skeleton, [data-testid*=skeleton], [data-testid*=loading]').or(page.getByText(/loading/i)); > 237 \| expect.soft(await loading.count(), `${s.id}: no lo |
| A12 | Settings (uh_super) | `/settings` | FAIL | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(async () => (await s |
| A13 | Audit log | `/audit` | FAIL | FAIL | Error: A13: no loading indicator during a slow request expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 235 \| await spaGo(page, BASE[s.app] + s.route); 236 \| const loading = page.locator('[aria-busy=true], [role=progressbar], .skeleton, [data-testid*=skeleton], [data-testid*=loading]').or(page.getByText(/loading/i)); > 237 \| expect.soft(await loading.count(), `${s.id}: no lo |
| A14 | Role gating | — | FAIL | FAIL | Error: A14: no <h1> / level-1 heading expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 203 \| expect.soft(missing, `${s.id} ${s.name}: missing required elements at ${page.url()}`).toEqual([]); 204 \| expect.soft(bad, `${s.id}: page shows "${bad}"`).toBeUndefined(); > 205 \| expect.soft(h1, `${s.id}: no <h1> / level-1 heading`).toBeGreaterThan(0); \| ^ 206 \| expect.soft(failedA |
| P01 | Home (`Website`) | `/` | PASS | PASS |  |
| P02 | Mobile layout | `/` @ 390 px | PASS | PASS |  |
| P03 | For partners / join | `/partners` | PASS | PASS |  |
| P04 | About | `/about` | PASS | PASS |  |
| P04b | Contact | `/contact` | PASS | PASS |  |
| P05 | Privacy | `/privacy` | PASS | PASS |  |
| P05b | Terms | `/terms` | PASS | PASS |  |
| P05c | Refund and cancellation policy | `/refund-policy` | PASS | PASS |  |
| P08 | Doctors | `/doctors` | PASS | PASS |  |
| P09 | Lab tests | `/lab-tests` | PASS | PASS |  |
| P10 | Diet | `/diet` | PASS | PASS |  |
| P11 | Help / FAQ | `/help` | PASS | PASS |  |
| P06 | 404 | `/does-not-exist` | PASS | PASS |  |
| P07 | SEO basics | all | NOT RUN | NOT RUN |  |

## Cross-screen journeys (ui/flows)

| Journey | Mock | Real API | First failure |
|---|---|---|---|
| F-A1 support agent cannot refund above ₹2,000 | FAIL | PASS | Error: still on sign-in after verifying OTP expect(page).not.toHaveURL(expected) failed Expected pattern: not /sign-?in\|login/i Received string: "http://localhost:5274/sign-in" Timeout: 15000ms Call log: - still on sign-in after verifying OTP with timeout 15000ms 33 × locator resolved to <html lang="en">…</html> - unexpected value "http://localhost:5274/sign-in" at harness.ts:75 73 \| const verif |
| F-A2 sidebar is narrowed by role | FAIL | FAIL | Error: OTP code input did not appear after sending OTP code input did not appear after sending expect(received).toBeGreaterThan(expected) Expected: > 0 Received: 0 Call Log: - Timeout 15000ms exceeded while waiting on the predicate at harness.ts:81 79 \| const single = page.locator('input[autocomplete=one-time-code]'); 80 \| const digit1 = page.getByLabel(/Digit 1/i); > 81 \| await expect.poll(asy |
| F-A3 finance approves then pays a draft settlement | FAIL | PASS | Error: still on sign-in after verifying OTP expect(page).not.toHaveURL(expected) failed Expected pattern: not /sign-?in\|login/i Received string: "http://localhost:5274/sign-in" Timeout: 15000ms Call log: - still on sign-in after verifying OTP with timeout 15000ms 33 × locator resolved to <html lang="en">…</html> - unexpected value "http://localhost:5274/sign-in" at harness.ts:75 73 \| const verif |
| F-A4 bookings export CSV downloads a file | FAIL | PASS | Error: still on sign-in after verifying OTP expect(page).not.toHaveURL(expected) failed Expected pattern: not /sign-?in\|login/i Received string: "http://localhost:5274/sign-in" Timeout: 15000ms Call log: - still on sign-in after verifying OTP with timeout 15000ms 33 × locator resolved to <html lang="en">…</html> - unexpected value "http://localhost:5274/sign-in" at harness.ts:75 73 \| const verif |
| F-M1 new customer signs in, sets up profile, books pay-at-clinic, then cancels with refund preview | FAIL | FAIL | Error: at least one slot button expect(locator).toBeVisible() failed Locator: getByRole('button', { name: /^\d{1,2}:\d{2}( ?[AP]M)?$/i }).first() Expected: visible Timeout: 10000ms Error: element(s) not found Call log: - at least one slot button getByRole('button', { name: /^\d{1,2}:\d{2}( ?[AP]M)?$/i }).first() with timeout 10000ms - waiting for getByRole('button', { name: /^\d{1,2}:\d{2}( ?[AP]M |
| F-M2 sign-in validation: short number keeps Send disabled or shows an error | PASS | PASS |  |
| F-M3 booking detail renders every reachable status | SKIP | FAIL | Error: OTP send for h1_admin failed: HTTP 429 {"error":{"code":"otp_limit","message":"Too many codes requested. Try again in an hour."}} at ../api/lib/http.ts:124 122 \| const channel: Channel = target.includes('@') ? 'email' : 'whatsapp'; 123 \| const s = await sendOtp(target, channel); > 124 \| if (s.status >= 300) throw new Error(`OTP send for ${label} failed: ${describeRes(s)}`); \| ^ 125 \| c |
| F-W1 front desk checks in the next patient (pay-at-clinic collects payment) | FAIL | PASS | Test timeout of 90000ms exceeded. |
| F-W2 doctor starts a consult, writes a prescription and completes | FAIL | FAIL | Error: completion feedback expect(received).toBe(expected) // Object.is equality Expected: true Received: false 45 \| await clickFirst(page, /Complete\|Finish\|Save and complete/i); 46 \| if (await visibleAny(page, /Are you sure\|Confirm/i, 2000)) await clickFirst(page, /Complete\|Confirm\|Yes/i); > 47 \| expect(await visibleAny(page, /Completed\|Done\|sent to the patient\|prescription saved/i, 10 |
| F-W3 lab staff assigns a collector | FAIL | FAIL | Error: nothing visible to click matching /Assign collector/i at harness.ts:50 48 \| await page.waitForTimeout(250); 49 \| } while (Date.now() < until); > 50 \| throw new Error(sawDisabled ? `control matching ${m} is visible but disabled` : `nothing visible to click matching ${m}`); \| ^ 51 \| } 52 \| 53 \| export async function fillField(page: Page, label: Matcher, value: string) { at clickFirst ( |
| F-W4 leave over booked slots warns with the affected bookings | FAIL | PASS | Error: nothing visible to click matching /Leave or holiday/i at harness.ts:39 37 \| for (let i = 0; i < n; i++) if (await c.nth(i).isVisible()) { await c.nth(i).click(); return; } 38 \| } > 39 \| throw new Error(`nothing visible to click matching ${m}`); \| ^ 40 \| } 41 \| 42 \| export async function fillField(page: Page, label: Matcher, value: string) { at clickFirst (/home/claude/urbanhealth/nex |
| F-W5 front desk cannot open hospital payouts | FAIL | PASS | Error: expect(received).toBe(expected) // Object.is equality Expected: true Received: false 75 \| await uiSignIn(page, 'web', identity('web', 'front_desk')); 76 \| await page.goto(BASE.web + '/hospital/payouts'); > 77 \| expect(await visibleAny(page, /don't have access\|not allowed\|forbidden\|no access/i)).toBe(true); \| ^ 78 \| expect(await visibleAny(page, /Next payout\|Commission/i, 1500)).toB |

## Scenarios

| ID | Scenario | Result | Tests | First failure |
|---|---|---|---|---|
| S01 | New customer, WhatsApp OTP | PASS | 1 |  |
| S02 | WhatsApp fails → email fallback | PASS | 1 |  |
| S03 | Profile setup | PASS | 1 |  |
| S04 | Returning customer | PASS | 1 |  |
| S05 | Wrong code / lockout | PASS | 1 |  |
| S06 | Resend limits | PASS | 2 |  |
| S07 | Code expiry ⏱ | SKIP | 1 |  |
| S08 | Refresh rotation and logout | PASS | 1 |  |
| S09 | Staff sign in by email and phone | PASS | 10 |  |
| S10 | Account deletion | PASS | 1 |  |
| S11 | Unauthenticated access | PASS | 8 |  |
| S12 | Validation | PASS | 5 |  |
| S13 | Home | PASS | 1 |  |
| S14 | Search doctors/labs/diet/all with filters q, specialty, mode, gender, language, feeMax, availableToday, sort, lat/lng | PASS | 11 |  |
| S15 | Provider profile + slots | PASS | 1 |  |
| S16 | Lab tests + slots | PASS | 2 |  |
| S20 | Online pay → check-in → prescription → payout | PASS | 2 |  |
| S21 | Pay at clinic | PASS | 1 |  |
| S22 | Pay at clinic not allowed for video/lab | PASS | 1 |  |
| S23 | Booking for a family member | PASS | 2 |  |
| S24 | Idempotency | PASS | 1 |  |
| S25 | Quote = booking | NOT RUN | 0 |  |
| S30 | Video happy path | PASS | 1 |  |
| S31 | Doctor late 15 min ⏱ | SKIP | 1 |  |
| S32 | Video token access | PASS | 1 |  |
| S40 | Home collection to report | PASS | 1 |  |
| S41 | Lab visit flow | PASS | 1 |  |
| S42 | Sample rejected → free recollection | PASS | 1 |  |
| S43 | Collector scope | PASS | 1 |  |
| S44 | Illegal lab moves | PASS | 1 |  |
| S50 | Patient cancels 5 h before (online) | PASS | 1 |  |
| S51 | Patient cancels 2 h before | PASS | 1 |  |
| S52 | Patient cancels 30 min before | PASS | 1 |  |
| S53 | Preview does not cancel | NOT RUN | 0 |  |
| S54 | Clinic cancels | PASS | 2 |  |
| S55 | 3 clinic cancels in 7 days → review flag | PASS | 1 |  |
| S56 | Pay-at-clinic cancel | PASS | 1 |  |
| S57 | Cancel twice / cancel completed | PASS | 1 |  |
| S60 | Leave over booked slots | PASS | 1 |  |
| S61 | Schedule change over booked slots | PASS | 1 |  |
| S62 | Doctor own leave | PASS | 1 |  |
| S63 | Customer reschedule (clinic) | PASS | 1 |  |
| S64 | Video/lab: one free reschedule, not within 2 h | PASS | 1 |  |
| S65 | Desk reschedule | PASS | 1 |  |
| S70 | No-show sweep ⏱ | PASS | 2 |  |
| S71 | Payment expiry ⏱ | SKIP | 1 |  |
| S72 | Payment failure | PASS | 1 |  |
| S73 | Webhook signature | FAIL | 1 | S73 Razorpay webhook rejects bad signature, accepts a correctly signed one → AssertionError: signed webhook for unknown order should be accepted (2xx) and ignored: expected 404 to be less than 300 at /home/claude/urbanhealth/next/e2e/api/05-jobs-followup-race.test.ts:73:97 at processTicksAndRejections (node:internal/process/task_queues:103:5) at file:///home/claude/urbanhealth/next/e2e/node_modules/@vitest/runner/dist/chunk-hooks.js:752:20 |
| S74 | Reminders ⏱ | SKIP | 1 |  |
| S75 | Follow-up due ⏱ | NOT RUN | 0 |  |
| S76 | Weekly settlement ⏱ | SKIP | 1 |  |
| S80 | Free follow-up within 7 days | PASS | 1 |  |
| S81 | Not free for another patient / another provider / after 7 days ⏱ | NOT RUN | 0 |  |
| S82 | Double-booking race | PASS | 2 |  |
| S83 | Slot disappears after booking | NOT RUN | 0 |  |
| S90 | hospital_admin of H2 reads H1 | PASS | 2 |  |
| S91 | front_desk of H2 | PASS | 1 |  |
| S92 | doctor | PASS | 1 |  |
| S93 | lab_staff / collector of H2 | PASS | 1 |  |
| S94 | customer A reads B | PASS | 1 |  |
| S95 | Partner roles on admin routes | PASS | 7 |  |
| S96 | Admin sub-role gates | FAIL | 1 | S96 admin sub-role gates → AssertionError: expected 403 got HTTP 200 {"platform_fee_paise":1900,"commission_default_bps":1000,"tds_bps":10,"full_refund_hours":4,"half_refund_hours":1,"free_reschedule_hours":2,"support_refund_cap_paise":200000,"bot_refund_cap_paise":50000,"payment_expiry_minutes":15,"no_show_after_minutes":30,"video_doctor_late_minutes":15,"clinic_can: expected [ 403 ] to include 200 at Proxy.<anonymous> (fi |
| S97 | Role cannot make wrong transitions | PASS | 1 |  |
| S98 | Share consent off | PASS | 1 |  |
| S100 | Bot refund under ₹500 by policy | PASS | 1 |  |
| S101 | Bot refuses over ₹500 → handoff | FAIL | 1 | S101 refund over ₹500 goes to a human → AssertionError: expected 'bot' to be 'waiting_human' // Object.is equality at /home/claude/urbanhealth/next/e2e/api/07-support-settlement-onboarding.test.ts:41:52 at processTicksAndRejections (node:internal/process/task_queues:103:5) at file:///home/claude/urbanhealth/next/e2e/node_modules/@vitest/runner/dist/chunk-hooks.js:752:20 |
| S102 | "Talk to a person" | PASS | 1 |  |
| S103 | No medical advice | PASS | 1 |  |
| S104 | Support agent cap ₹2,000 | PASS | 1 |  |
| S105 | Refund cannot exceed paid | NOT RUN | 0 |  |
| S110 | Run | PASS | 1 |  |
| S111 | Approve → pay | PASS | 1 |  |
| S112 | Hold | PASS | 1 |  |
| S113 | Statement CSV | PASS | 1 |  |
| S114 | Only completed/report_ready money settles | PASS | 1 |  |
| S120 | Onboarding → review → live | PASS | 1 |  |
| S121 | Go live blocked | PASS | 1 |  |
| S122 | Pause | PASS | 1 |  |
| S123 | Non-ops cannot approve | PASS | 1 |  |
| S130 | Health | PASS | 1 |  |
| S131 | OpenAPI | PASS | 1 |  |
| S132 | Error shape + CORS + helmet | PASS | 1 |  |
| S133 | Rate limit `/auth/*` 20/min/IP | SKIP | 1 |  |
| S134 | Audit | PASS | 1 |  |
| S135 | PII | PASS | 1 |  |

## All scenario failures

- **S73** S73 Razorpay webhook rejects bad signature, accepts a correctly signed one → AssertionError: signed webhook for unknown order should be accepted (2xx) and ignored: expected 404 to be less than 300 at /home/claude/urbanhealth/next/e2e/api/05-jobs-followup-race.test.ts:73:97 at processTicksAndRejections (node:internal/process/task_queues:103:5) at file:///home/claude/urbanhealth/next/e2e/node_modules/@vitest/runner/dist/chunk-hooks.js:752:20
- **S96** S96 admin sub-role gates → AssertionError: expected 403 got HTTP 200 {"platform_fee_paise":1900,"commission_default_bps":1000,"tds_bps":10,"full_refund_hours":4,"half_refund_hours":1,"free_reschedule_hours":2,"support_refund_cap_paise":200000,"bot_refund_cap_paise":50000,"payment_expiry_minutes":15,"no_show_after_minutes":30,"video_doctor_late_minutes":15,"clinic_can: expected [ 403 ] to include 200 at Proxy.<anonymous> (fi
- **S101** S101 refund over ₹500 goes to a human → AssertionError: expected 'bot' to be 'waiting_human' // Object.is equality at /home/claude/urbanhealth/next/e2e/api/07-support-settlement-onboarding.test.ts:41:52 at processTicksAndRejections (node:internal/process/task_queues:103:5) at file:///home/claude/urbanhealth/next/e2e/node_modules/@vitest/runner/dist/chunk-hooks.js:752:20
