# Urban Health Next — screen inventory (QA checklist)

Built from `design/*.dc.html` (looks) and `docs/CONTRACT.md` (behaviour; the contract wins on behaviour).
Every row is one screen. Its ID is used by the Playwright spec (`e2e/ui/specs/<app>/<ID>.spec.ts`), the
screenshot (`e2e/screenshots/<app>/<ID>.png`) and `e2e/REPORT.md`.

Legend for the **States** column — every screen that loads data must show all four:
`L` loading (skeleton/spinner, no layout jump) · `E` empty (friendly copy + next action) · `X` error (message + Retry, API `{error.code}` mapped to copy, no raw JSON) · `S` success.
Global rules checked on every screen: page has an `<h1>`/accessible title; every control has a label;
touch targets ≥ 44 px; no console errors; no text "undefined", "NaN", "[object Object]", "null"; money shown as `₹` from integer paise;
times shown in Asia/Kolkata; humans see short codes (`B4502`, `L210`, `D0088`), never cuid ids.

Route column: the route the screen should live at. Where the lane picks a different path, update `e2e/ui/screens.ts` and this table together.

---

## A. Customer app — `apps/mobile` (Expo; tested via web export / `expo start --web`, `EXPO_PUBLIC_API_MOCK=1`)

| ID | Screen (mockup) | Route | Must show | Actions | States |
|---|---|---|---|---|---|
| M01 | Welcome (`Welcome`) | `/welcome` | Logo "Urban Health", headline "Your health, booked in a minute.", 3 value rows (doctors clinic/video, lab at home, diet), **Get started**, Terms + Privacy links | Get started → M02; Terms/Privacy open | S |
| M02 | Sign in (`SignIn`) | `/sign-in` | "Sign in or create an account", +91 prefix, Mobile number input (labelled), **Send OTP on WhatsApp**, "Use email instead", consent text with Terms/Privacy | Send OTP → M03; invalid number (≠10 digits) shows field error, button disabled; Use email → M04; API `channel_failed` → offer email; 429 → "Try again in N s" | S, X |
| M03 | OTP via WhatsApp (`OtpWhatsApp`) | `/otp-whatsapp` | "Check WhatsApp", masked number `+91 98••• ••210`, 6 digit boxes (labelled Digit 1–6), resend countdown (30 s), Change number, "Use email", **Verify and continue** | Paste/enter 123456 → new user → M05, existing → M06; wrong code → error + tries left; 5 wrong → locked; resend disabled until 0:00 | S, X (wrong code, expired, locked, resend limit) |
| M04 | OTP via email (`OtpEmail`) | `/otp-email` | "Sign in with email", Email input, "Code sent", 6 digit boxes, "Check your inbox and spam", Resend code, Use WhatsApp instead, **Verify and continue** | Invalid email error; verify 123456 → M05/M06 | S, X |
| M05 | Profile setup (`ProfileSetup`) | `/profile-setup` | "Number verified", Full name, Date of birth, City, Gender (Female/Male/Other), optional email, WhatsApp consent ON by default, Family members list + **Add family member**, **Continue** | Required-field validation; add family member (name, relation, gender, dob) → appears in list; Continue → M06 (PATCH /me + POST /patients) | S, X |
| M06 | Home (`BookHome`) | `/(tabs)` → `/` | Greeting + name, Search, quick actions Doctors / Lab tests / Dietitian / My reports, **Upcoming** booking card (date chip, doctor, time, hospital, mode, check-in hint), Specialities chips, Partner hospitals near you, Diet card, tab bar Home/Bookings/Reports/Profile | Search → M07; quick actions; upcoming card → M13; specialty chip → M07 filtered | L, E (no upcoming: card hidden / "Book your first visit"), X, S |
| M07 | Search / Find a doctor (`DoctorSearch`) | `/search?type=doctor` (also lab, diet, all) | Search input, filter chips Today / Video / Clinic / Fee / Language (+ gender, specialty, sort), result count "N doctors available…", cards: photo, name, qualification · years, hospital · distance, languages, Next slot, mode badge, fee, **Book** | Type query (debounced) → results; toggle filters → GET /search params; Book → M08 | L, E ("No doctors match…" + clear filters), X, S |
| M08 | Doctor / dietitian profile + slots (`DoctorProfile`) | `/provider/[id]` | Name, specialty · qualification · years, hospital, area, distance, rating, about, languages, Clinic visit / Video call toggle, 7-day date strip, Morning / Evening slot groups, "Who is this for?" (Me + family), summary line (date · time · mode), fee, **Continue to pay** | Pick mode/date/slot/patient → M09; no slots day → "No slots, next available …"; on_leave provider shows message; full slot disabled | L, E (no slots), X, S |
| M09 | Review and pay (`BookReview`) | `/book/review` | Provider card, Date, Time, Visit mode, Patient + Change, Reason for visit, **Consult fee**, **Platform fee ₹19** (0 for pay-at-clinic and free follow-up), discount if any, **Total**, pay method UPI / Card / **Pay at clinic** (clinic mode only), cancellation policy line (must say *full refund ≥ 4 h, 50 % 1–4 h, none < 1 h* — mockup says "2 hours", contract wins), **Pay and book** | POST /bookings/quote on load; Pay → Razorpay (test: /payments/test/complete) → M11; pay at clinic → M11 directly; slot taken (409) → back to M08 with message; free follow-up shows "Free follow-up" ₹0 | L, X, S |
| M10 | Payment status | `/book/pay/[id]` (or sheet) | Processing spinner; failure state "Payment failed" with **Try again** and **Choose another slot**; expiry notice (15 min) | Retry creates new order; after 15 min booking shows `payment_failed` | L, X (failed, expired), S |
| M11 | Booking confirmed (`BookConfirmed`) | `/book/confirmed` | "You're booked!", Booking ID short code (B…/L…/D…), provider + specialty + hospital, Paid / Pay at clinic badge, When, Where (clinic address or "Video call" or "Home"), Add to calendar, WhatsApp confirmation line (reminders 24 h and 1 h — mockup says 2 h), What to bring, **View booking** | View booking → M13 | S |
| M12 | My bookings (`MyBookings`) | `/(tabs)/bookings` | Tabs Upcoming / Past / Cancelled; cards with date, mode label (Clinic visit / Video call / Home collection / Lab visit), provider/test, status chip from `STATUS_LABEL`, prep hint (fasting); Recent: "Consult done" + View prescription | Tab switch → GET /bookings?status=; card → M13; View prescription → M21 | L, E per tab, X, S |
| M13 | Booking detail (`BookingDetail`) | `/booking/[id]` | Code, provider, date · time · mode, **check-in QR/code** (clinic), progress stepper per flow (§5), queue position on the day, hospital address + Directions, **Reschedule**, **Cancel**, **Chat with support**; video: **Join waiting room** from T-10 min; paid/refund block; prescription/report link when done; Rate visit when completed | Reschedule/Cancel → M14; Join → M15; Chat → M28 | L, X, S **for every status**: pending_payment, payment_failed, confirmed, checked_in, with_doctor, waiting_room, in_call, completed, cancelled_by_patient (refund amount + UTR), cancelled_by_clinic (100 % refund + **next free slot offer**), no_show, rescheduled (link to new booking), collector_assigned, collector_on_way, sample_collected, processing, report_ready, sample_rejected (free re-collection booking link) |
| M14 | Reschedule or cancel (`BookCancel`) | `/booking/[id]/cancel` | Header with code · provider · time, segmented Reschedule / Cancel, new time chips, reasons (Feeling better / Time doesn't work / Booked by mistake / Other), **refund preview** from `POST /bookings/:id/cancel?preview=1` (Full refund / 50 % / No refund + amount + "to your UPI in 3–5 working days"), **Keep booking**, **Cancel booking** | Cancel → confirmed state + refund; reschedule picks slot → POST /reschedule → new booking; video/lab second reschedule or < 2 h → blocked message | L, X, S (100 %, 50 %, 0 % previews) |
| M15 | Video waiting room (`VideoConsult`) | `/booking/[id]/video` | Connection quality, camera preview, Camera on / Mic on toggles, doctor card + "15 min call", countdown "N min to join", Share old reports toggle, consent text, **Join call** (disabled until T-10 min) | Join → GET /video-token → M16; doctor late 15 min → cancelled + refund message | L, X, S |
| M16 | In call | `/bookings/[id]/call` | Remote video, self view, mute, camera, end call, timer | End → M13 | S |
| M17 | Lab tests at home (`LabBook`) | `/lab` | Search tests, Popular packages (name, N tests, fasting hrs, price, Add/Added ✓), Home collection / At lab toggle, collection date strip + hour slots, address card + Change, sticky summary "N package · day time · total", **Book collection** | Add tests; slot needs pincode serviceable; unserviceable pincode message; Book → M09 (lab variant) | L, E, X, S |
| M18 | Lab test detail | `/labs/tests/[id]` | Name, includes list, sample type, fasting hours, TAT, price, home collection badge, Add | Add → M17 cart | L, X, S |
| M19 | Lab tracking (`LabTracking`) | `/booking/[id]` (lab) | Test name + code `L…`, Arriving in N mins, slot, collector name + "ID verified", fasting reminder, stepper Collector assigned → On the way → Sample collected → At the lab → Report ready, Reschedule, Get help | Get help → M28 | S per lab status |
| M20 | Reports (`Reports`) | `/(tabs)/reports` | Filter chips Everyone / Me / family names / Prescriptions; grouped by patient; report card (lab, date, N tests, Ready/Processing, in range vs to discuss counts), Share with doctor, Download; prescription rows; disclaimer "Summaries are a guide, not a diagnosis…" | Download → GET /reports/:id/file signed URL; Share toggles ShareGrant | L, E, X, S |
| M21 | Prescription (`Prescription`) | `/prescription/[id]` | Date · mode, doctor + Reg. no. + hospital, Doctor's note, medicines (name, dose, timing, days, 1-1-1 pattern), Tests advised + **Book these tests**, Follow-up in N days + **Book follow-up** (free within 7 days), Download PDF, Share on WhatsApp | Book tests → M17 prefilled; Book follow-up → M08 with free follow-up | L, X, S |
| M22 | Diet plan view (from dietitian) | `/diet-plans/[id]` | Dietitian, goals, week plan, linked videos, Download PDF | | L, X, S |
| M23 | Notifications (`Notifications`) | `/notifications` | **Mark all read**, Today / Earlier groups, items for every §10 event (confirmed, reminder, video room open, collector on the way with ETA, report ready, prescription ready, refund sent with amount + UTR, cancelled by clinic with next slot, follow-up due + Book follow-up), unread dot | Tap → deep link; Mark all read → POST /notifications/read | L, E, X, S |
| M24 | Profile (`Profile`) | `/(tabs)/profile` | Avatar initials, name, masked phone · WhatsApp verified, Edit, Family members, Saved addresses, Payment methods, **Share reports with my doctors** toggle, **Updates on WhatsApp** toggle, Language (English), Help and support, Privacy policy and terms, **Delete account and data**, **Log out** | Toggles → PUT /me/consents; Log out → POST /auth/logout → M01 | L, X, S |
| M25 | Edit profile | `/profile/edit` | name, email, gender, dob, city | Save → PATCH /me | S, X |
| M26 | Family members | `/profile/family` (+ `/new`, `/[id]`) | list with relation + age, add/edit/delete form (name, relation self/mother/father/spouse/child/other, gender, dob, blood group) | CRUD /patients; cannot delete `self` | L, E, X, S |
| M27 | Saved addresses | `/profile/addresses` (+ form) | label, line1, line2, area, city, pincode, map pin | CRUD /addresses; pincode validation | L, E, X, S |
| M28 | Delete account | `/profile/delete` | Explains deletion within 30 days, what is kept (tax records), confirm checkbox, **Delete my account** | DELETE /me → signed out | S, X |
| M29 | Support chat (`SupportChat`) | `/support` (`?bookingId=`) | "Urban Health assistant · AI", no-medical-advice notice, message bubbles user/bot/agent/system, refund card (booking code, amount, Sent, UTR), "A team member will join in ~5 min" banner on handoff, quick replies Reschedule / Refund status / **Talk to a person**, message input (labelled) + send | Send → POST /support/threads/:id/messages; Talk to a person → status waiting_human | L, X, S |
| M30 | Diet setup (`V2Diet`) | `/diet/preferences` | Step 1 of 2, Goal chips (Stay healthy / Manage sugar / Lose weight / Heart care), What you eat (Vegetarian / Egg / Non-veg / Vegan / Jain), region "Food from …" + Change, Avoid chips (Dairy / Gluten / Nuts / Spicy), **Create my plan** | PUT /diet/preferences → M31 | S, X |
| M31 | Diet plan with videos (`V2DietPlan`) | `/diet` (tab) | Week strip Mon–Sun, meal-prep video card, Today's Breakfast / Lunch / Snack / Dinner each with ▶ video length, **Talk to a dietitian** card (20 min video, price, **Book**) | Video → M32; Book → M07 `type=diet` / M08 | L, E (no prefs → M30), X, S |
| M32 | Diet video (`V2DietVideo`) | `/diet/video/[id]` | YouTube player (youtubeId), title, length, cooking time, steps checklist, Up next, **Book a dietitian** | | L, X, S |
| M33 | Rate visit | `/bookings/[id]/review` | 1–5 stars, text, Submit | POST /bookings/:id/review (only once, only after completed) | S, X |
| M34 | Help / Privacy / Terms / Language | `/profile/legal`, `/profile/language` | static content; language list (English only) | | S |
| M35 | Global: offline / session expired / 404 | any | offline banner + retry; session expired → M02; unknown route → "Page not found" + Home | | X |

## B. Partner web — `apps/web` (port 5173, `VITE_API_MOCK=1` for mock)

| ID | Screen (mockup) | Route | Must show | Actions | States |
|---|---|---|---|---|---|
| W01 | Staff sign in | `/login` | Email or phone input, Send code, 6-digit code, Verify, resend timer, "Get code by email" | OTP 123456 → role home (`homeFor`): hospital_admin `/hospital`, front_desk `/desk`, doctor/dietitian `/doctor`, lab_staff `/lab`, collector `/lab/collector` | S, X |
| W02 | Forbidden | `/403` | "You don't have access" + link home | Role opening another area (e.g. front_desk → `/hospital/payouts`) lands here | S |
| W03 | Hospital dashboard (`HospitalAdmin`) | `/hospital` | Sidebar: Dashboard, Doctors and schedules, Front desk, Lab, Payouts, Staff and access; hospital name, date · branches, **+ Add doctor**; KPI tiles Bookings today, Checked in, No-shows, Revenue this week; Doctors today table (doctor, speciality, slots, booked, status On duty / Video only / On leave); Lab collections today (home visits, collected, reports due, Open lab view); Next payout amount + date + **View statement** | Add doctor → W06; View statement → W12 | L, E, X, S |
| W04 | Onboarding wizard (`HospitalSignup`) | `/hospital/onboarding/:step` (1–6) | Stepper: 1 Hospital details, 2 Licences and registrations, 3 Doctors, 4 Lab, 5 Bank and GST, 6 Agreement; "STEP n OF 6"; step 2 document cards (Clinical establishment registration, Lab accreditation, GSTIN, PAN) each with status Verified / In review / Missing + Upload/Replace; Back, **Save for later**, **Save and continue**; help line | Upload → presign + POST documents; save step; submit at 6 → status in_review | L, X, S (draft, in_review, rejected with note, live) |
| W05 | Doctors list | `/hospital/doctors` | table: name, specialty, fees, status, schedule link, search | Add/Edit/Deactivate | L, E, X, S |
| W06 | Add / edit doctor | `/hospital/doctors/new`, `/hospital/doctors/:id` | kind doctor/dietitian, name, qualification, registration no, experience, gender, languages, specialties, about, photo, clinic fee, video fee, free follow-up days (7) | Save → POST/PATCH /hospital/providers; validation errors per field | S, X |
| W07 | Schedule (`HospitalSchedule`) | `/hospital/doctors/:id/schedule` | Doctor picker, **+ Leave or holiday**, **Save schedule**, week grid MON–SUN with blocks (Clinic / Video / Leave / Off) and times, legend, Booking rules: slot length, patients per slot, clinic fee, video fee, free follow-up within 7 days; note on leave over booked slots | Save → PUT schedule; **409 affected_bookings → dialog listing bookings, "Cancel and refund" (apply=1)**; Leave dialog (from, to, reason) → same 409 flow | L, X, S |
| W08 | Lab tests catalogue | `/hospital/lab-tests` | name, code, includes, sample type, fasting hours, price, home collection, TAT | CRUD | L, E, X, S |
| W09 | Staff and access | `/hospital/staff` | list (name, role, phone/email, status), **Invite** (role front_desk/doctor/dietitian/lab_staff/collector) | Invite; Disable/Enable | L, E, X, S |
| W10 | Hospital bookings | `/hospital/bookings` | search q, date, status filter, table code/patient/provider/time/payment/status | open → detail drawer with timeline | L, E, X, S |
| W11 | Payouts | `/hospital/payouts` | next payout, settlements list (period, gross, commission, GST, TDS, refunds, net, status, UTR) | **Download statement CSV** | L, E, X, S |
| W12 | Settlement statement | `/hospital/payouts/:id` | line items per booking with split | CSV | L, X, S |
| W13 | Front desk today (`V2Reception`) | `/desk` | Nav Today / Calendar / Patients / Billing; clinic name + date; Find a patient; **+ Add walk-in**; tiles Booked today, Waiting now, With a doctor, Done; columns Arriving next (name, time, doctor, mode, paid in app / pay at desk, **Check in**, Send reminder), Waiting room (wait time, token, **Send to doctor**), With doctor (room, started), Done | Check in (pay-at-clinic → collect dialog amount + method) → token; Send to doctor; **Mark no-show**; **Reschedule** | L, E, X, S |
| W14 | Walk-in dialog | `/desk` (dialog) | phone → find patient (existing list / new), name, gender, age, doctor, time, reason | POST /desk/bookings | S, X |
| W15 | Desk calendar / patients / billing | `/desk/calendar`, `/desk/patients`, `/desk/billing` | day/week view per doctor; patient lookup; pay-at-clinic collections for the day | | L, E, X, S |
| W16 | Doctor today (`V2Doctor`) | `/doctor` | "Good morning, Dr …", counters Today / Waiting / Done; NOW card (time, mode · status, patient name + age, reason, lab report shared, medicines, visit count, **History**, **Start consult**); Up next list with status chips (Waiting / Video / Booked); Running late **+10 min** | Start → POST /start → W17 | L, E, X, S |
| W17 | Consult + prescription | `/doctor/bookings/:id` | patient summary, history (only with ShareGrant, otherwise "Patient has not shared"), **Prescription form**: diagnosis, medicines rows (name, dose, frequency, days, notes), advice, tests, follow-up in days; **Complete** | POST prescription; Complete → booking completed, customer sees M21 | L, X, S |
| W18 | Diet plan form (dietitian) | `/doctor/bookings/:id` (dietitian) | goals, week plan, pick videos | POST diet-plan | S, X |
| W19 | Doctor video room | `/doctor/bookings/:id/video` | video, patient info, end call, notes side panel | GET video-token; in_call → completed | S, X |
| W20 | Doctor leave | `/doctor/leave` | from, to, reason; affected bookings warning | POST /doctor/leave | S, X |
| W21 | Lab bookings | `/lab` | date + status filters, list (code L…, patient, test, mode, slot, status, collector), **Assign collector**, status buttons from `nextStatuses`, **Upload report** (file + summary inRange/flagged), **Reject sample** | assign / status / report | L, E, X, S |
| W99 | Not found | `/no-such-page` | "Not found" + home link | | S |
| W22 | Collector today (`V2Lab`) | `/lab/collector` | Lab name, counters Home visits / Collected / Reports due, NEXT STOP card (slot, distance, patient, address, test, fasting, tubes, **Navigate**, **Scan tube barcodes**), Later today list; buttons **On the way**, **Arrived**, **Collected** | status moves | L, E, X, S |

## C. Urban Health console — `apps/admin` (port 5174)

Mockups `AdminOps` and `AdminOrder` show pharmacy *orders*; pharmacy is out of launch scope, so they must be adapted to **bookings** (no "Orders", "Riders", "Pharmacies", "Prescription check" in the shipped UI).

| ID | Screen (mockup) | Route | Must show | Actions | States |
|---|---|---|---|---|---|
| A01 | Admin sign in | `/login` | email/phone, OTP, verify | uh_* only; customer/hospital roles refused | S, X |
| A02 | Live operations (`AdminOps`) | `/` or `/live` | Sidebar Live operations, Bookings, Support (badge count), Partners, Settlements, Diet library (+ Refunds, Users, Settings, Audit by role); date + auto refresh; system status; KPI tiles bookings today, in progress, need attention, no-shows; pipeline by status; **Needs attention** list (doctor late, payment failures, clinic cancels, waiting_human chats); partners online; Claude support agent stats + **Open support inbox** | Item → A04 / A05 | L, E, X, S |
| A03 | Bookings (`AdminBookings`) | `/bookings` | "All hospitals · today · N bookings", **Export CSV**, filters Date / Hospital / Type / Status / Search, table ID / Patient / Hospital / Doctor or test (· mode) / Time / Payment (Paid · UPI / Pay at clinic / Refunded) / Status / Open; tiles No-shows today (%), Cancelled (by patients · by clinics), Clinic cancellations note | Filters → query; Export → CSV download; Open → A04 | L, E, X, S |
| A04 | Booking detail (`AdminOrder`, adapted) | `/bookings/:id` | code, status, timeline of BookingEvents (time, from→to, actor + role, reason), payments, refunds, **money split** (customer paid, platform fee, commission 10 %, GST on commission 18 %, TCS (0 for exempt), TDS 0.1 %, partner net, hold status), people (customer, hospital, provider/collector) with Call; actions **Force status** (reason required), **Refund** (amount ≤ role cap), Message customer | force → audited; refund over cap → error `refund_cap_exceeded` | L, X, S |
| A05 | Support escalations (`AdminSupport`) | `/support` | queue "Handed to a person" (customer, booking, wait time, subject, reason tag), thread view with **Summary from the Claude agent** + "Why handed over", messages, suggested fix, **Assign to me**, **Reply**, **Refund**, **Resolve** | reply/assign/resolve; refund ≤ ₹2,000 for uh_support | L, E, X, S |
| A06 | Partners pipeline (`AdminPartners`) | `/partners` | **+ Invite partner**, stage counts (draft/applied, documents, agreement, training, live + paused, rejected, **review flag** for 3 clinic cancels/7 days), partner card list | Open → A07 | L, E, X, S |
| A07 | Partner detail | `/partners/:id` | hospital info, "N of 6 checks done", each document with status + **Verify** / **Reject** (note), commercial terms (commissionBps edit), **Make live** (disabled until checks pass, "N steps left"), **Pause** | verify/reject/go live/pause/commission → audited | L, X, S |
| A08 | Settlements (`AdminSettlements`) | `/settlements` | period "Week of …" + payout date, Export TCS (GSTR-8), Commission invoices, TDS report; KPI Sales, Commission, Tax to deposit, Payable to partners; table Partner / Bookings / Sales / Commission / GST / TCS (Exempt for healthcare) / TDS / Refunds / Payout / Status (draft / approved / paid / on hold + reason); totals; **Run settlement**, **Approve**, **Hold**, **Pay** | Run → drafts; approve → hold → pay with UTR | L, E, X, S |
| A09 | Refunds | `/refunds` | refund list (booking, amount, reason, by, status, UTR), **New refund** with cap message per role | POST /admin/refunds | L, E, X, S |
| A10 | Diet library | `/diet` | videos table (title, dish, region, tags, YouTube id, duration, published), add/edit | CRUD | L, E, X, S |
| A11 | Admin users (uh_super) | `/users` | users, roles, status, invite | | L, E, X, S |
| A12 | Settings (uh_super) | `/settings` | platform fee paise, default commission, cancellation windows, refund caps, tds_bps | save → audited | L, X, S |
| A13 | Audit log | `/audit` | filters entity / actor, rows (time, actor, role, action, entity, before/after diff, ip) | | L, E, X, S |
| A14 | Role gating | — | uh_support sees no Settlements/Users/Settings; uh_finance no Partners/Support; uh_ops no Users/Settings | direct URL → 403 screen | S |

## D. Public website — `apps/site`

The mockup advertises **Medicines / pharmacy / riders**; pharmacy is out of scope at launch. The shipped site must lead with booking (doctors clinic + video, lab tests at home or lab, diet + dietitian).

| ID | Screen (mockup) | Route | Must show | Actions | States |
|---|---|---|---|---|---|
| P01 | Home (`Website`) | `/` | Header (logo, Services, How it works, Diet, For partners, **Get the app**), hero with city badge + headline + search, trust ticks, Services cards (Doctors, Lab tests, Diet — no Medicines), How it works steps for booking, Diet section + **Build my diet plan**, For partners cards (Hospitals & clinics, Labs, Doctors/dietitians) with Join links, app download (Google Play, App Store), footer (About, Partners, Privacy, Terms, Contact, urbanhealth.in) | anchor nav scrolls; Join → P03; Get the app → stores | S |
| P02 | Mobile layout | `/` @ 390 px | no horizontal scroll, menu button | | S |
| P03 | For partners / join | `/partners` | benefits, how onboarding works (6 steps), **Join as a hospital** → web `/hospital/onboarding/1` sign-in | | S |
| P04 | About | `/about` | who we are, booking-only scope | | S |
| P04b | Contact | `/contact` | email, WhatsApp, partner contact | | S |
| P05 | Privacy | `/privacy` | full policy text (DPDP Act, health data consent, deletion within 30 days) | | S |
| P05b | Terms | `/terms` | terms of use | | S |
| P05c | Refund and cancellation policy | `/refund-policy` | must match §6: 100 % ≥ 4 h, 50 % 1–4 h, 0 % < 1 h; clinic cancel 100 % incl. platform fee; platform fee ₹19 | | S |
| P08 | Doctors | `/doctors` | specialties, clinic + video, Get the app | | S |
| P09 | Lab tests | `/lab-tests` | home collection, popular tests | | S |
| P10 | Diet | `/diet` | diet plans, meal-prep videos, dietitian call | | S |
| P11 | Help / FAQ | `/help` | FAQ, support contact | | S |
| P06 | 404 | `/does-not-exist` | Not found + Home link | | S |
| P07 | SEO basics | all | `<title>`, meta description, og tags, favicon, single h1, robots.txt, sitemap.xml | | S |

---

## Booking status × screen matrix (every status must render on each listed screen)

| Status | M12 chip | M13 detail | M19 track | W10/W13/W16/W21 | A03/A04 |
|---|---|---|---|---|---|
| pending_payment | Waiting for payment | pay now / expires in | — | hidden from queue | ✓ |
| payment_failed | Payment failed | try again | — | — | ✓ |
| confirmed | Confirmed | check-in code / join from T-10 | ✓ | ✓ Check in | ✓ |
| checked_in | Checked in | queue position | — | Waiting room | ✓ |
| with_doctor | With doctor | ✓ | — | With doctor | ✓ |
| waiting_room | In waiting room | Join call | — | doctor: Waiting | ✓ |
| in_call | In call | Rejoin | — | doctor: In call | ✓ |
| completed | Completed | prescription + rate | — | Done | ✓ |
| collector_assigned | Collector assigned | collector name | ✓ | lab | ✓ |
| collector_on_way | Collector on the way | ETA | ✓ | collector | ✓ |
| sample_collected | Sample collected | ✓ | ✓ | lab | ✓ |
| processing | Processing | ✓ | ✓ | lab | ✓ |
| report_ready | Report ready | View report | ✓ | lab | ✓ |
| sample_rejected | Sample needs re-collection | free re-collection link | ✓ | lab | ✓ |
| cancelled_by_patient | Cancelled | refund amount + UTR | ✓ | ✓ | ✓ |
| cancelled_by_clinic | Cancelled by clinic | 100 % refund + next free slot | ✓ | ✓ | ✓ |
| no_show | Missed | no refund | ✓ | No-show | ✓ |
| rescheduled | Rescheduled | link to new booking | ✓ | ✓ | ✓ |

## Design vs contract discrepancies found while building this list (contract wins)

1. `OtpWhatsApp`: "The code works for **10 minutes**" — contract §3 says **5 minutes**.
2. `BookReview`: "Free cancellation up to **2 hours** before" and `BookCancel`: "within 2 hours … may not be refunded" — contract §6: full ≥ 4 h, 50 % 1–4 h, 0 % < 1 h.
3. `BookConfirmed`: "We'll remind you **2 hours** before" — contract §8: 24 h and 1 h.
4. `AdminOps`, `AdminOrder`, `AdminPartners` (drug licence, pharmacist), `AdminSettlements` (pharmacies), `AdminSupport` (wrong medicine), `Website` (Medicines, riders) are pharmacy-flavoured; pharmacy is out of scope.
5. `AdminSupport` tag "Refund over ₹200" — bot cap is **₹500** (§6).
6. `BookCancel` shows code `UH-B-20418`; contract §1 short codes are `B4502` style.
