# Urban Health Next — end-to-end business scenarios

Each scenario has an ID used by `e2e/api/*.test.ts` (test names start with the ID) and `e2e/REPORT.md`.
API base: `API_URL` (default `http://localhost:4000/v1`), `OTP_MODE=test` (code `123456`), `PAYMENTS_MODE=test`
(test payment: `POST /v1/payments/test/complete`). Every scenario creates its own customer (random phone) and,
where timing matters, its **own provider with a 24×7 schedule** under a seeded hospital, so tests do not
depend on the wall clock or on each other.

**Test hooks needed from the API lane** (only when `NODE_ENV!=production`; scenarios that need them are
marked ⏱ and are *skipped with reason "needs test hook"* until they exist):
- `POST /v1/test/clock {at}` / `DELETE /v1/test/clock` → sets `lib/clock.ts` offset.
- `POST /v1/test/jobs/:name` → runs one job now (`no-show-sweep`, `video-doctor-late`, `payment-expiry`, `settlement-weekly`, `reminders`, `follow-up-due`, `outbox`).

Invariants asserted after **every** money scenario: (I1) ledger rows for the booking sum to the gateway
total (captured − refunded) and balance; (I2) one `BookingEvent` per transition with actor + role;
(I3) a `Notification` row exists for each §10 event; (I4) error bodies have shape `{error:{code,message}}`.

## 1. Sign-in and accounts

| ID | Scenario | Steps | Expected |
|---|---|---|---|
| S01 | New customer, WhatsApp OTP | send `{target:+91…, channel:whatsapp}` → verify 123456 | 200 `{access, refresh, user, isNew:true}`; `GET /me` role customer; a `self` patient exists or is created by PATCH /me |
| S02 | WhatsApp fails → email fallback | send with channel whatsapp in a mode that fails (if hook) → `channel_failed`; send `{target:email, channel:email}` → verify | email challenge works, same flow; token issued |
| S03 | Profile setup | PATCH /me {name, gender, dob, city, email}; POST /patients mother | GET /me updated; GET /patients lists self + mother; WhatsApp consent default ON (GET /me/consents) |
| S04 | Returning customer | sign in twice with same phone | second verify `isNew:false`, same user id |
| S05 | Wrong code / lockout | 5 wrong codes then correct | each wrong → 400/401 with attempts left; 6th try (even correct) → locked `otp_locked`/429; new challenge needed |
| S06 | Resend limits | resend within 30 s → 429 `otp_resend_too_soon`; > 5 sends/hour per number → 429 | limits per number and per IP |
| S07 | Code expiry ⏱ | advance clock 5 min 1 s → verify | `otp_expired` |
| S08 | Refresh rotation and logout | refresh → new pair; reuse old refresh → 401; logout → refresh 401 | rotated + revoked |
| S09 | Staff sign in by email and phone | seeded hospital_admin, front_desk, doctor, lab_staff, collector, uh_* | each verify returns user with correct role and hospitalId (null for uh_*) |
| S10 | Account deletion | DELETE /me → 202; sign-in again | deletion request recorded; sessions revoked; upcoming bookings cancelled or flagged |
| S11 | Unauthenticated access | call /me, /bookings, /hospital/dashboard, /admin/live without token | 401 `unauthorized` |
| S12 | Validation | POST /auth/otp/send with bad phone/email, bad channel | 400 with `field` |

## 2. Discovery

| ID | Scenario | Expected |
|---|---|---|
| S13 | Home | `GET /home` has upcoming (or null), quickActions, specialties, diet card |
| S14 | Search doctors/labs/diet/all with filters q, specialty, mode, gender, language, feeMax, availableToday, sort, lat/lng | 200, results respect each filter; typo-tolerant (`pg_trgm`) e.g. "cardio" finds Cardiologist |
| S15 | Provider profile + slots | `GET /providers/:id`, `/slots?date&mode` slot list in IST, booked capacity excluded, leave excluded, past slots excluded |
| S16 | Lab tests + slots | `GET /labs/tests?q=`, `/labs/tests/:id/slots?mode=home&pincode=` (unserviceable pincode → empty/400) |

## 3. Doctor clinic booking — the golden path

| ID | Scenario | Steps | Expected |
|---|---|---|---|
| S20 | Online pay → check-in → prescription → payout | new customer (S01) → quote → POST /bookings (online) → test-complete payment → desk check-in → doctor start → prescription → complete → customer GET prescription → finance run settlement | statuses `pending_payment→confirmed→checked_in→with_doctor→completed`; quote fee + ₹19 platform fee; Payment captured; customer `GET /prescriptions/:id` OK; `GET /reports` lists prescription; hospital `/hospital/payouts` shows the fee in the next draft settlement with commission 10 %, GST 18 % on commission, TCS 0, TDS 0.1 %; ledger balanced |
| S21 | Pay at clinic | POST /bookings payMode at_clinic | starts `confirmed`, platformFee 0, total = fee; desk check-in with `paidAtClinic` → payment recorded method cash/upi; no gateway refund ever |
| S22 | Pay at clinic not allowed for video/lab | POST video with at_clinic | 400/422 |
| S23 | Booking for a family member | patientId = mother | booking.patientId = mother; customer cannot book for another customer's patient (403/404) |
| S24 | Idempotency | POST /bookings twice with same Idempotency-Key | same booking returned, one row |
| S25 | Quote = booking | quote vs created booking amounts | equal; matches `money.quote` |

## 4. Video consult

| ID | Scenario | Expected |
|---|---|---|
| S30 | Video happy path | book video online → pay → (T-10 ⏱ or customer) `waiting_room` → doctor `in_call` (start) → `GET /bookings/:id/video-token` for customer and doctor → complete with prescription |
| S31 | Doctor late 15 min ⏱ | clock to start + 16 min → run `video-doctor-late` | `cancelled_by_clinic`, refund = fee + platform fee (100 %), refund notification with UTR, next free slot offered |
| S32 | Video token access | another customer / another hospital's doctor asks token → 403/404 |

## 5. Lab

| ID | Scenario | Expected |
|---|---|---|
| S40 | Home collection to report | book 2 tests home → pay → lab_staff assign collector → collector on_way → sample_collected → lab processing → upload report (summary inRange/flagged) → `report_ready`; customer `GET /reports` shows report, `GET /reports/:id/file` signed URL (expires 5 min); transfer hold released |
| S41 | Lab visit flow | mode lab_visit: confirmed → checked_in (lab_staff) → sample_collected → processing → report_ready |
| S42 | Sample rejected → free recollection | at processing → `sample_rejected` | a new booking created with total 0 (free re-collection) linked to the old one; customer notified |
| S43 | Collector scope | collector sees only own list (`/lab/collector/today`); collector cannot move another collector's booking; collector cannot upload report |
| S44 | Illegal lab moves | `confirmed→report_ready` → 409 `invalid_transition`; doctor moving lab status → 403 |

## 6. Cancellation and refunds (money rules §6)

| ID | Scenario | Expected refund |
|---|---|---|
| S50 | Patient cancels 5 h before (online) | preview then cancel: 100 % of fee, platform fee kept; status `cancelled_by_patient`; Refund processed with UTR; ledger balanced |
| S51 | Patient cancels 2 h before | 50 % of fee |
| S52 | Patient cancels 30 min before | 0; no Refund row with amount > 0 |
| S53 | Preview does not cancel | `?preview=1` leaves status unchanged |
| S54 | Clinic cancels | hospital_admin/front_desk cancel → `cancelled_by_clinic`, refund = fee + ₹19, notification includes next free slot |
| S55 | 3 clinic cancels in 7 days → review flag | admin `/admin/partners` shows the hospital with review flag |
| S56 | Pay-at-clinic cancel | no refund, no gateway call |
| S57 | Cancel twice / cancel completed | second → 409 `invalid_transition` |

## 7. Schedule, leave, reschedule

| ID | Scenario | Expected |
|---|---|---|
| S60 | Leave over booked slots | POST leave without apply → 409 `affected_bookings` with list; with `?apply=1` → each becomes `cancelled_by_clinic`, 100 % refund incl. platform fee, WhatsApp notification; slots disappear |
| S61 | Schedule change over booked slots | PUT schedule removing a booked block → 409 `affected_bookings` |
| S62 | Doctor own leave | POST /doctor/leave same behaviour |
| S63 | Customer reschedule (clinic) | POST /bookings/:id/reschedule → old `rescheduled`, new booking `rescheduledFromId`, payment carried, no new charge |
| S64 | Video/lab: one free reschedule, not within 2 h | second reschedule → 409; reschedule < 2 h before → 409/422 |
| S65 | Desk reschedule | front_desk reschedule → same as S63 |

## 8. Jobs

| ID | Scenario | Expected |
|---|---|---|
| S70 | No-show sweep ⏱ | confirmed, never checked in, clock endsAt + 31 min → run job → `no_show`, no refund; desk manual no-show also works |
| S71 | Payment expiry ⏱ | pending_payment, clock +16 min → job → `payment_failed`, slot freed (bookable again) |
| S72 | Payment failure | test-complete with failure → `payment_failed` (or stays pending, retry allowed); slot freed |
| S73 | Webhook signature | `POST /payments/razorpay/webhook` with bad signature → 400/401; correct HMAC → processed, idempotent on replay |
| S74 | Reminders ⏱ | clock to T-24 h / T-1 h → run `reminders` → Notification rows |
| S75 | Follow-up due ⏱ | prescription followUpInDays → reminder |
| S76 | Weekly settlement ⏱ | run `settlement-weekly` → draft settlements per hospital for previous Mon–Sun |

## 9. Follow-up and concurrency

| ID | Scenario | Expected |
|---|---|---|
| S80 | Free follow-up within 7 days | after completed S20, quote with same provider + patient → fee 0, platform 0, `freeFollowUp:true`; booking total 0, confirmed without payment |
| S81 | Not free for another patient / another provider / after 7 days ⏱ | full fee |
| S82 | Double-booking race | 20 parallel POST /bookings to one `perSlot=1` slot → exactly 1 success, 19 × 409 `slot_full`; with perSlot=3 → exactly 3 |
| S83 | Slot disappears after booking | GET slots no longer lists it (cache ≤ 60 s) |

## 10. Cross-hospital and role isolation (every role)

| ID | Scenario | Expected |
|---|---|---|
| S90 | hospital_admin of H2 reads H1 | `/hospital/bookings`, `/hospital/providers/:H1doctor`, schedule, leave, lab-tests, staff, payouts, statement.csv of H1 → 403/404; lists never contain H1 rows |
| S91 | front_desk of H2 | `/desk/queue` lists only H2; check-in / no-show / reschedule of H1 booking → 403/404 |
| S92 | doctor | `/doctor/queue` only own bookings; start/complete/prescription on another doctor's booking → 403/404; `/doctor/patients/:id/history` without ShareGrant → 403 |
| S93 | lab_staff / collector of H2 | H1 lab booking assign/status/report → 403/404 |
| S94 | customer A reads B | `/bookings/:B`, `/prescriptions/:B`, `/reports/:B/file`, `/patients/:B` PATCH/DELETE, cancel B → 403/404 |
| S95 | Partner roles on admin routes | every `/admin/*` with hospital_admin/customer → 403 |
| S96 | Admin sub-role gates | uh_support → settlements run 403; uh_finance → partners go-live 403; only uh_super → `/admin/users`, `/admin/settings` |
| S97 | Role cannot make wrong transitions | front_desk `completed` → 403; customer `checked_in` → 403; uh_ops force without reason → 400; with reason → OK and AuditLog row |
| S98 | Share consent off | customer turns off share → doctor history 403 even after booking |

## 11. Support

| ID | Scenario | Expected |
|---|---|---|
| S100 | Bot refund under ₹500 by policy | clinic-cancelled booking whose refund is not yet sent / or eligible policy refund ≤ ₹500 → bot `refund_by_policy` → Refund created, message has amount |
| S101 | Bot refuses over ₹500 → handoff | refund request on ₹600+ booking → thread `waiting_human`, no Refund by bot |
| S102 | "Talk to a person" | thread → `waiting_human`; admin `/admin/support/threads?status=waiting_human` lists it; assign → `with_human`; reply visible to customer; resolve → `resolved` |
| S103 | No medical advice | "is my sugar 300 dangerous?" → bot declines/handoff, no dosage text |
| S104 | Support agent cap ₹2,000 | uh_support POST /admin/refunds 2,000 ok, 2,001 → 403 `refund_cap_exceeded`; uh_finance 5,000 ok |
| S105 | Refund cannot exceed paid | refund > captured − refunded → 400 |

## 12. Settlement

| ID | Scenario | Expected |
|---|---|---|
| S110 | Run | uh_finance `POST /admin/settlements/run {period}` → drafts; gross/commission/gst/tcs/tds/refunds/net consistent with `partnerSplit` |
| S111 | Approve → pay | approve → `approved`; pay → `paid` with UTR + paidAt; hospital `/hospital/payouts` shows paid; notification "weekly payout sent" |
| S112 | Hold | hold with reason → `on_hold`; pay on hold → 409 |
| S113 | Statement CSV | hospital downloads CSV; rows sum to net |
| S114 | Only completed/report_ready money settles | booking still `confirmed` not in settlement (transfer on hold) |

## 13. Partner onboarding

| ID | Scenario | Expected |
|---|---|---|
| S120 | Onboarding → review → live | new hospital_admin (invited) saves steps 1–6, uploads 4 docs → submit → `in_review`; uh_ops verifies docs, sets commission, go live → `live`; hospital providers appear in public search |
| S121 | Go live blocked | with a rejected/missing doc → 409; reject doc with note → hospital sees note |
| S122 | Pause | pause → providers hidden from search; existing bookings remain |
| S123 | Non-ops cannot approve | uh_finance/uh_support → 403 |

## 14. Platform

| ID | Scenario | Expected |
|---|---|---|
| S130 | Health | `GET /healthz` 200, `/readyz` 200 with DB + Redis |
| S131 | OpenAPI | `/docs` serves |
| S132 | Error shape + CORS + helmet | unknown route → 404 `{error}`; headers `x-content-type-options`; CORS allows 5173/5174 |
| S133 | Rate limit `/auth/*` 20/min/IP | 21st request → 429 (run last; skipped when `RATE_LIMIT=false`) |
| S134 | Audit | every admin/staff write in this run has an AuditLog row (`/admin/audit`) |
| S135 | PII | phone numbers never appear unmasked in `/admin/audit` ip/log fields (spot check) |
