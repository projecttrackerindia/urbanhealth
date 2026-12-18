# Urban Health Next — build contract

This is the single source of truth for every build lane. The screens in `design/*.dc.html` are the visual authority. Where this file and a screen disagree on behaviour, this file wins. Where they disagree on looks, the screen wins.

Launch scope: **booking only**. That covers doctor visits (clinic and video), lab tests (at the lab or home collection) and dietitian calls (video). Pharmacy delivery is out of scope for this launch. The Diet tab is in scope: meal-prep videos link to YouTube, and users can book a dietitian.

## 1. Stack

| Part | Tech | Folder |
|---|---|---|
| API | Node 22, TypeScript, Fastify 5, Prisma 6, PostgreSQL 16, Redis (BullMQ jobs, rate limits) | `services/api` |
| Shared | TypeScript: zod schemas, enums, state machines, money maths | `packages/shared` |
| Customer app | Expo (React Native), expo-router, TanStack Query | `apps/mobile` |
| Partner + admin web | React 19 + Vite + React Router + TanStack Query | `apps/web` |
| Local infra | docker compose: postgres, redis, mailpit | `infra` |

Money is always stored as **integer paise**. Times are stored in UTC and shown in Asia/Kolkata. IDs are cuid2 strings; humans see the short code instead (`B4502` for a doctor booking, `L210` for a lab booking, `D0088` for a dietitian booking).

## 2. Roles

| Role | App | What they can do |
|---|---|---|
| `customer` | mobile | Book for self and family members, pay, cancel, reschedule, see reports and prescriptions, chat with support |
| `hospital_admin` | web `/hospital` | Onboarding, doctors, schedules, fees, staff, lab tests, payouts, all bookings of their hospital |
| `front_desk` | web `/desk` | Today's queue, check-in, walk-ins, collect pay-at-clinic, mark no-show, reschedule |
| `doctor` | web `/doctor` (mobile-friendly) | Own queue, start/end consult, video room, write prescription, ask for follow-up, leave |
| `dietitian` | web `/doctor` | Same as doctor, for dietitian calls; writes a diet plan instead of a prescription |
| `lab_staff` | web `/lab` | Lab bookings, assign collector, sample collected, processing, upload report |
| `collector` | web `/lab/collector` (mobile-friendly) | Own home-visit list, on the way, arrived, collected |
| `uh_ops` | web `/admin` | Live bookings, overrides, partner onboarding review |
| `uh_support` | web `/admin` | Support escalations, refunds up to ₹2,000 |
| `uh_finance` | web `/admin` | Settlements, payouts, refunds of any size, tax reports |
| `uh_super` | web `/admin` | Everything above, plus admin users and settings |

A staff user belongs to exactly one hospital (`hospitalId`), except `uh_*` users, who have none. Every API check is scoped: a hospital user can never read another hospital's data. Tests must prove this for each route.

## 3. Sign-in (OTP)

- A customer signs in with a phone number. The code goes by **WhatsApp** (Meta Cloud API, template `uh_otp`). The customer can choose **email** instead ("Get code by email" on the OTP screen). The email goes through SMTP. In production that SMTP server is Gmail / Google Workspace or another provider, set in env.
- Staff (web) sign in with email or phone in the same way.
- The code is 6 digits and valid for 5 minutes, with at most 5 tries. A new code can be sent after 30 seconds, and at most 5 times per hour per number and per IP. Only a hash of the code is stored (`sha256(code + pepper)`).
- Test mode: with `OTP_MODE=test`, nothing is sent, the code is always `123456`, and it is logged. `OTP_MODE=live` needs `WA_PHONE_NUMBER_ID`, `WA_TOKEN`, `SMTP_URL` and `MAIL_FROM`. If WhatsApp sending fails, the API returns `channel_failed` so the app can offer email.
- Sessions: a 15-minute access JWT plus a 30-day refresh token, rotated on each use and stored hashed. Logout revokes the token. The mobile app keeps tokens in SecureStore. The web app keeps the refresh token in an httpOnly cookie.
- New customers go to ProfileSetup (name, gender, date of birth, optional email, city). WhatsApp consent is on by default and can be switched off later.

## 4. Data model (Prisma, `services/api/prisma/schema.prisma`)

Core tables (the field lists are the minimum):

- `User` (id, phone unique?, email unique?, name, role, hospitalId?, status active|disabled, createdAt)
- `OtpChallenge` (id, target, channel whatsapp|email, codeHash, attempts, expiresAt, consumedAt)
- `Session` (id, userId, refreshHash, userAgent, expiresAt, revokedAt)
- `Patient` (id, ownerUserId, name, relation self|mother|father|spouse|child|other, gender, dob, bloodGroup?): this is a family member record, and a customer has one `self` patient
- `Address` (id, userId, label, line1, line2, area, city, pincode, lat, lng)
- `Hospital` (id, name, slug, type hospital|clinic|lab|diet_center, status draft|in_review|live|paused|rejected, gstin, pan, bankAccountRef (Razorpay linked-account id, never the raw number), commissionBps, city, area, lat, lng, about, photos)
- `Branch` (id, hospitalId, name, address fields, lat, lng, phone, openHours json)
- `PartnerDocument` (id, hospitalId, kind clinical_establishment|lab_accreditation|gst|pan|cancelled_cheque|agreement, fileKey, status uploaded|verified|rejected, expiresAt?, note)
- `Specialty` (id, name, slug, icon), `Language` (code, name)
- `Provider` (id, hospitalId, userId?, kind doctor|dietitian, name, qualification, registrationNo, experienceYears, gender, languages[], specialtyIds[], about, photoUrl, clinicFeePaise, videoFeePaise, freeFollowUpDays (default 7), status active|on_leave|inactive, ratingAvg, ratingCount, searchVector tsvector)
- `Schedule` (id, providerId, branchId?, weekday 0–6, start "09:00", end "12:00", mode clinic|video, slotMinutes, perSlot)
- `Leave` (id, providerId, from, to, reason)
- `Slot`: never stored. Slots are generated from Schedule minus Leave minus booked capacity, and cached in Redis for 60s.
- `LabTest` (id, hospitalId, name, code, includes[], sampleType, fastingHours, priceP, homeCollection bool, tatHours, searchVector)
- `Booking` (id, code unique, type doctor|lab|diet, mode clinic|video|home|lab_visit, patientId, customerId, hospitalId, branchId?, providerId?, labTestIds[], startsAt, endsAt, addressId?, status (see §5), payMode online|at_clinic, feePaise, platformFeePaise, discountPaise, totalPaise, notes, cancelReason?, cancelledBy?, followUpOfId?, tokenNo?, videoRoomId?, collectorUserId?, createdAt)
- `BookingEvent` (id, bookingId, from, to, actorUserId, actorRole, reason, at): an append-only history of every state change
- `Payment` (id, bookingId, gateway razorpay, orderId, paymentId?, status created|authorized|captured|failed|refunded|partially_refunded, amountPaise, method, capturedAt)
- `Refund` (id, paymentId, bookingId, amountPaise, reason, initiatedBy, status pending|processed|failed, gatewayRefundId, utr?)
- `LedgerEntry` (id, bookingId?, hospitalId, kind fee|commission|gst_on_commission|tcs|tds|refund|adjustment|payout, amountPaise (signed), settlementId?, at)
- `Settlement` (id, hospitalId, periodFrom, periodTo, grossPaise, commissionPaise, gstPaise, tcsPaise, tdsPaise, refundsPaise, netPaise, status draft|approved|paid|on_hold, transferId?, utr?, paidAt)
- `Prescription` (id, bookingId, providerId, patientId, diagnosis, medicines json[{name,dose,frequency,days,notes}], advice, tests[], followUpInDays?, pdfKey, signedAt)
- `DietPlan` (id, bookingId, providerId, patientId, goals, weekPlan json, videoIds[], pdfKey)
- `LabReport` (id, bookingId, patientId, fileKey, summary json {inRange, flagged}, status processing|ready, releasedAt)
- `Report` view: lab reports, prescriptions and diet plans per patient, shown on the Reports screen
- `ShareGrant` (id, patientId, providerId, scope reports, expiresAt?): a provider sees reports only for patients who booked with them while consent is on
- `Review` (id, bookingId unique, rating 1–5, text, hidden)
- `Notification` (id, userId, kind, title, body, data json, channel push|whatsapp|email|inapp, readAt, sentAt)
- `DeviceToken` (id, userId, expoToken)
- `DietVideo` (id, title, dishName, region, dietTags[], youtubeId, durationSec, steps[], published)
- `DietPreference` (id, userId, goal, type veg|egg|nonveg|vegan|jain, region, allergies[], mealsPerDay)
- `SupportThread` (id, userId, bookingId?, status bot|waiting_human|with_human|resolved, assignedTo?, priority, createdAt)
- `SupportMessage` (id, threadId, from user|bot|agent|system, body, meta json, at)
- `AuditLog` (id, actorUserId, actorRole, action, entity, entityId, before json, after json, ip, at): written for every admin and staff write
- `Setting` (key, value json): commission default, cancellation windows, refund caps, platform fee

Search indexes: `pg_trgm` and `tsvector` GIN indexes on Provider (name, qualification, specialty names, hospital name, area), LabTest (name, includes) and Hospital (name, area). Search ranks by text rank, then distance (Haversine with lat/lng; PostGIS is not needed), then next-available slot, then rating.

## 5. Booking state machines (`packages/shared/src/states.ts`)

Every change goes through `transition(booking, to, actor)`. That function checks the table below, writes a `BookingEvent`, and fires side effects (notifications, ledger, refunds) in the same DB transaction, or as an outbox job for anything external.

**Doctor or dietitian (clinic):**
`pending_payment → confirmed → checked_in → with_doctor → completed`
- Side exits: `cancelled_by_patient`, `cancelled_by_clinic`, `no_show`, `payment_failed`, `rescheduled` (the old booking is closed and a new booking is created with `rescheduledFromId`)
- `pay at clinic` skips `pending_payment`. It starts at `confirmed`, and front desk marks it paid at check-in.

**Video (doctor or dietitian):**
`pending_payment → confirmed → waiting_room (from 10 min before) → in_call → completed`
- Side exits are the same. If the doctor does not join within 15 min, the booking becomes `cancelled_by_clinic` with an automatic full refund.

**Lab:**
- Home collection: `pending_payment → confirmed → collector_assigned → collector_on_way → sample_collected → processing → report_ready`
- At the lab: `pending_payment → confirmed → checked_in → sample_collected → processing → report_ready`
- Side exits: `cancelled_by_patient`, `cancelled_by_clinic`, `no_show`, `sample_rejected` (gives a free re-collection booking)

Who may make each move is coded in the shared table, for example: only front desk or admin sets `checked_in`; only the doctor sets `with_doctor` or `in_call` and `completed`; only a collector or lab staff moves the lab collection steps; only `uh_*` users can force any move, which needs a reason and is audited.

## 6. Money rules (`packages/shared/src/money.ts`)

- Platform fee: ₹19 per online booking (Setting `platform_fee_paise`, default 1900). The customer pays it, Urban Health keeps it, and it includes 18% GST.
- Commission: `hospital.commissionBps`, default 1000 (10%), taken on the fee. GST on commission is 18%, charged to the hospital.
- TCS under GST section 52 is 0.5% of net taxable supplies, and applies **only when the supply is taxable**. Doctor and diagnostic fees are exempt healthcare services, so TCS is 0 for them. The code keeps a per-item `taxable` flag, so the rule is in place if a future service is taxable.
- TDS under income tax section 194-O is 0.1% of the gross amount (Setting `tds_bps` = 10). The CA confirms this rate before launch.
- Online payments use Razorpay Route. A booking's transfer to the hospital's linked account is created **on hold**. The hold is released when the booking is `completed` or `report_ready`, and then the amount falls into the weekly settlement. Settlement runs every Monday for the previous Mon–Sun, finance approves it, and payout is on Tuesday.
- Cancellations by the patient: ≥ 4 h before start gives a full refund of the fee (the platform fee is kept); 1–4 h before gives 50%; < 1 h or a no-show gives nothing. A video or lab booking can be rescheduled for free once, up to 2 h before.
- Cancellations by the clinic or Urban Health always give a 100% refund including the platform fee, plus an offer of the next free slot. Three clinic cancellations in 7 days set the hospital's `review` flag on the admin Partners screen.
- Free follow-up: a booking with the same provider for the same patient within `freeFollowUpDays` of a completed visit has fee 0 and no platform fee.
- Refund limits by role: `uh_support` up to ₹2,000. The Claude support bot can auto-refund only by the policy rules above, never above ₹500, and anything else goes to a human. `uh_finance` and `uh_super` have no limit.
- Every money move writes balanced `LedgerEntry` rows. A test checks that the ledger sums to the gateway total for every booking.

## 7. API (`/v1`, JSON, zod-validated, OpenAPI at `/docs`)

Errors use the shape `{ error: { code, message, field? } }`. Pagination is cursor-based (`?cursor=&limit=`). Lists accept `?q=` search where it makes sense. Every write takes an `Idempotency-Key` header (stored for 24h).

- **Auth:** `POST /auth/otp/send {target, channel}` · `POST /auth/otp/verify {challengeId, code}` → `{access, refresh, user, isNew}` · `POST /auth/refresh` · `POST /auth/logout` · `GET /me` · `PATCH /me`
- **Customer:** `GET/POST/PATCH/DELETE /patients` · `/addresses` · `GET /home` (upcoming booking, quick actions, specialties, diet card) · `GET /search?q=&type=doctor|lab|diet|all&lat&lng&specialty&mode&gender&language&feeMax&availableToday&sort` · `GET /specialties` · `GET /providers/:id` · `GET /providers/:id/slots?date=&mode=` · `GET /labs/tests?q=` · `GET /labs/tests/:id/slots?date=&mode=home|lab_visit&pincode=` · `POST /bookings/quote` · `POST /bookings` → `{booking, payment: {razorpayOrderId,…}}` · `POST /payments/razorpay/webhook` (signature-checked) · `GET /bookings?status=upcoming|past` · `GET /bookings/:id` · `POST /bookings/:id/cancel {reason}` (returns the refund preview first when `?preview=1`) · `POST /bookings/:id/reschedule {startsAt}` · `POST /bookings/:id/review` · `GET /bookings/:id/video-token` · `GET /reports?patientId=` · `GET /reports/:id/file` (signed URL) · `GET /prescriptions/:id` · `GET /notifications` · `POST /notifications/read` · `POST /devices` · `GET/PUT /diet/preferences` · `GET /diet/plan` · `GET /diet/videos?q=&tag=` · `GET /diet/videos/:id` · `GET/PUT /me/consents` · `DELETE /me` (account deletion request, done within 30 days)
- **Support:** `POST /support/threads` · `GET /support/threads/:id` · `POST /support/threads/:id/messages`: the bot answers through `SupportAgent` (Anthropic API, model from env `SUPPORT_MODEL`). Its tools are `get_booking`, `get_refund_status`, `cancel_booking_preview`, `refund_by_policy` and `handoff_to_human`. The bot never gives medical advice. A "Talk to a person" request or a low confidence answer → `waiting_human`.
- **Hospital (`/hospital/*`, scoped):** onboarding steps 1–6 (`/hospital/onboarding/:step`), documents upload (presigned), `/hospital/dashboard`, `/hospital/providers` CRUD, `/hospital/providers/:id/schedule` (GET/PUT whole week; a PUT that hits booked slots returns `409 affected_bookings` with the list), `/hospital/providers/:id/leave` (POST; with `?apply=1` it cancels affected bookings as clinic cancellations, notifies on WhatsApp and refunds), `/hospital/lab-tests` CRUD, `/hospital/staff` invite/disable, `/hospital/bookings?q=&date=&status=`, `/hospital/payouts`, `/hospital/settlements/:id/statement.csv`
- **Desk:** `/desk/queue?date=&providerId=` · `POST /desk/bookings` (walk-in: phone → finds or creates customer) · `POST /desk/bookings/:id/check-in {paidAtClinic?}` · `/no-show` · `/reschedule`
- **Doctor:** `/doctor/queue?date=` · `POST /doctor/bookings/:id/start` · `/complete` · `GET /doctor/patients/:patientId/history` (only with a ShareGrant) · `POST /doctor/bookings/:id/prescription` · `POST /doctor/bookings/:id/diet-plan` · `POST /doctor/leave`
- **Lab:** `/lab/bookings?date=&status=` · `POST /lab/bookings/:id/assign {collectorUserId}` · `POST /lab/bookings/:id/status {to}` · `POST /lab/bookings/:id/report` (upload; summary json) · `/lab/collector/today`
- **Admin (`/admin/*`):** `/admin/live` (counts and alerts) · `/admin/bookings?q=&hospital=&type=&status=&date=` (+ `export.csv`) · `/admin/bookings/:id` (timeline, payments, refunds, force transition) · `/admin/partners?status=` · `/admin/partners/:id` (documents verify/reject, go live, pause, commission) · `/admin/support/threads?status=` · assign/reply/resolve · `/admin/refunds` (POST with role caps) · `/admin/settlements?period=` · `/admin/settlements/run` · `/:id/approve` · `/:id/hold` · `/:id/pay` · `/admin/diet/videos` CRUD · `/admin/users` (uh_super) · `/admin/settings` · `/admin/audit?entity=&actor=`

## 8. Jobs (BullMQ)

- `reminders`: WhatsApp reminders at 24h and 1h before a booking, and "join video" 10 min before
- `no-show-sweep`: marks bookings as no-show 30 min after `endsAt` when they were confirmed and never checked in
- `video-doctor-late`: the 15-minute rule from §5
- `payment-expiry`: `pending_payment` older than 15 min → `payment_failed`, and the slot is freed
- `settlement-weekly`: builds draft settlements on Monday at 02:00 IST
- `outbox`: sends WhatsApp, email and push messages, with retries
- `follow-up-due`: reminds the patient when a prescription's follow-up date is near

## 9. Slot booking safety

The insert takes a Postgres advisory lock on `(providerId, startsAt)`, or `(hospitalId, labSlotKey)` for labs, then re-checks capacity inside the transaction. A unique partial index stops double booking when `perSlot = 1`. A test fires 20 parallel bookings at one slot and expects exactly `perSlot` to succeed.

## 10. Notifications (templates in `services/api/src/notify/templates.ts`)

| Event | Messages |
|---|---|
| booking confirmed | WhatsApp, in-app and push |
| reminders | 24h and 1h |
| video room open | |
| collector on the way | includes the ETA |
| report ready | |
| prescription ready | |
| refund sent | includes the amount and UTR |
| booking cancelled by clinic | includes the next free slot |
| follow-up due | |
| partner messages | application approved or rejected; weekly payout sent; new booking (front desk) |

Every message is also stored as a `Notification` row so the in-app list matches.

## 11. Non-functional

- Rate limits: 100 req/min per user and 20 req/min per IP on `/auth/*`.
- Security: helmet headers, CORS allow-list, zod validation on every input, no PII in logs (phone numbers masked), files private on S3 with 5-min signed URLs, all secrets in env only, and `.env.example` committed with blank values.
- Observability: pino logs with a request id, `/healthz` and `/readyz`.
- Tests: Vitest with a real Postgres (docker or a local cluster). Every route gets a happy path, a role check and a hospital-scope check. Every state-machine edge, every money rule, the concurrency test and the OTP limits are tested.
- Seed data: 1 super admin, 3 hospitals in Kochi and Bengaluru, 12 doctors across 8 specialties, 2 dietitians, 25 lab tests, 1 lab with 2 collectors, 5 customers with family members, about 60 bookings across every state, 20 diet videos, a settlement week.
- Accessibility: every control has a label, touch targets are ≥ 44 px, and text meets AA contrast.
- English is the only language at launch; all copy is kept in one strings file per app, so more languages can be added later.
