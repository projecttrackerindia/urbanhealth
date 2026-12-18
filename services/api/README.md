# Urban Health API (`services/api`)

Fastify 5 + Prisma 6 (PostgreSQL 16) + BullMQ/Redis. Implements `docs/CONTRACT.md`: OTP sign-in, search, slots,
bookings and their state machines, Razorpay payments with a balanced ledger, refunds, weekly settlements, partner
onboarding, desk / doctor / lab / admin consoles, notifications (outbox), and a Claude support bot.

State machines and money maths come from `packages/shared` (`states.ts`, `money.ts`); request/response zod
schemas live in `packages/shared/src/api.ts` so the apps can import them too. The production build bundles the
shared code (tsup), so `dist/` runs on its own.

## Setup

```bash
bash ../../infra/dev-db.sh        # Postgres on :54329 (dbs uh, uh_test) and Redis on :63790 — or use infra/docker-compose.yml
cp .env.example .env              # defaults work locally: OTP_MODE=test, PAYMENTS_MODE=test, STORAGE=local
npm install                       # also runs prisma generate
npm run migrate                   # prisma migrate deploy
npm run seed                      # WIPES app tables, then loads the demo data set and prints logins
npm run seed -- --today           # ADDS work for later today for every role (no wipe); --now=ISO or the API test clock
npm run dev                       # http://localhost:4000, OpenAPI UI at /docs
npm run worker                    # BullMQ jobs (or set RUN_JOBS_IN_API=true)
```

| Script | What it does |
|---|---|
| `dev` / `dev:worker` | tsx watch for the API / the job worker |
| `build` / `start` / `worker` | tsup bundle to `dist/`; run the API / the worker from it |
| `test` | Vitest against real Postgres (`uh_test`, wiped per test) + the shared package's unit tests |
| `typecheck` / `lint` | `tsc --noEmit` for the API and the shared package |
| `migrate` | `prisma migrate deploy` |
| `seed` | demo data (§11). Refuses to run with `NODE_ENV=production` |
| `openapi` | writes `openapi.json` (same spec as `/docs/json`) for the frontend lanes |

## Demo logins (after `npm run seed`)

`OTP_MODE=test`: nothing is sent and the code is always **123456**.
`POST /v1/auth/otp/send {"target":"+919876500001","channel":"whatsapp"}` → `POST /v1/auth/otp/verify {"challengeId","code":"123456"}`.

| Role | Phone | Who |
|---|---|---|
| customer | +919876500001 | Ravi Kumar, Kochi (mother + daughter) |
| customer | +919876500003 | Arjun Iyer, Bengaluru |
| hospital_admin | +919100000001 | Periyar Health Hospital, Kochi |
| front_desk | +919100000002 | Periyar Health Hospital |
| doctor | +919100000003 | Dr. Anjali Menon |
| dietitian | +919100000004 | Sreeja Mohan |
| hospital_admin | +919200000001 | Jayanagar Family Clinic, Bengaluru |
| lab_staff | +919300000002 | Malabar Diagnostics, Kochi |
| collector | +919300000003 | Biju Joseph |
| uh_ops / uh_support / uh_finance / uh_super | +919000000002 / …03 / …04 / …01 | Urban Health team |

## Environment

See `.env.example`. Everything external sits behind an interface with a live and a fake implementation:

| Concern | Env | Fake (default) | Live |
|---|---|---|---|
| OTP + notifications | `OTP_MODE`, `NOTIFY_MODE` | in-memory, code 123456 | WhatsApp Cloud API + SMTP + Expo push |
| Payments | `PAYMENTS_MODE` | fake gateway; `POST /v1/payments/test/complete {bookingId, outcome}` signs and replays a webhook | Razorpay (orders, refunds, Route transfers) |
| Files | `STORAGE` | `./storage`, HMAC-signed 5-minute URLs served at `/v1/files/*` | S3 (`S3_BUCKET`, presigned URLs) |
| Support bot | `SUPPORT_BOT` / `ANTHROPIC_API_KEY` | rule-based bot | Claude via `@anthropic-ai/sdk`, model `SUPPORT_MODEL` |
| Video | `VIDEO_PROVIDER` | signed room tokens | add a provider behind `src/adapters/video.ts` |

`loadConfig` refuses to start with `OTP_MODE=live` or `PAYMENTS_MODE=live` without their secrets, and in production
without `JWT_SECRET`.

### Switching OTP to live WhatsApp + Gmail SMTP

1. **WhatsApp (Meta Cloud API).** In Meta Business Manager create a WhatsApp app, add the business phone number and
   note its *Phone number ID*. Create a permanent System User token with `whatsapp_business_messaging`.
   Create an **Authentication** template named `uh_otp` (language `en`) with a copy-code button; the API sends the
   code as the body parameter and as the button parameter. Also approve the notification templates listed in
   `src/notify/templates.ts` (`uh_booking_confirmed`, `uh_reminder_24h`, …) with the same parameter order.
   Set `WA_PHONE_NUMBER_ID`, `WA_TOKEN` (and `WA_API_VERSION` if needed).
2. **Gmail / Google Workspace SMTP.** Turn on 2-step verification for the sending account, create an *App password*,
   then set `SMTP_URL=smtps://you%40yourdomain.in:APP_PASSWORD@smtp.gmail.com:465` (URL-encode `@` as `%40`) and
   `MAIL_FROM="Urban Health <no-reply@yourdomain.in>"`. Any SMTP provider works the same way.
   Locally you can point `SMTP_URL=smtp://127.0.0.1:1025` at mailpit from `infra/docker-compose.yml`.
3. Set `OTP_MODE=live` (and `NOTIFY_MODE=live` if it differs). If WhatsApp fails the API answers
   `502 channel_failed`, and the app offers "Get code by email" (`channel: "email"`, with `email` when the target is a phone).

### Razorpay live

Set `PAYMENTS_MODE=live`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, and point a webhook at
`POST /v1/payments/razorpay/webhook` for `payment.captured`, `payment.failed`, `order.paid` and `refund.processed`.
Each hospital needs a Route linked account id (`acc_…`) in onboarding step 5 (`bankAccountRef`; raw account numbers are never stored).

## How it fits together

- `src/app.ts` — plugins (helmet, CORS allow-list, JWT, rate limits 100/min per user and 20/min per IP on `/auth/*`,
  swagger), error shape `{ error: { code, message, field? } }`, `Idempotency-Key` replay (24 h), request ids, and an
  audit row for every staff/admin write.
- `src/services/transition.ts` — the only way a booking changes status: checks the shared table, writes a
  `BookingEvent`, and runs side effects (notifications, refunds, ledger, transfer release) in the same transaction;
  gateway calls run after commit. `uh_*` force moves need a reason and are audited.
- `src/services/bookings.ts` — quote / create / reschedule. Creation takes `pg_advisory_xact_lock` on the slot key,
  re-counts capacity, and a partial unique index (`Booking_exclusive_slot_uq`) backs `perSlot = 1`.
- `src/services/slots.ts` — slots are generated (Schedule − Leave − booked) and cached in Redis for 60 s with a
  per-provider version key that is bumped on every change.
- `src/services/ledger.ts` — three books (`partner`, `platform`, `tax`). For every booking the entries sum to
  captured − refunded. Settlements (`src/services/settlements.ts`) sum unsettled partner entries of bookings released
  (completed, report ready, cancelled, no-show) before the period end; late refunds roll into the next week.
- `src/services/search.ts` — `pg_trgm` + generated `tsvector` columns (raw SQL migration); ranking is text rank →
  Haversine distance → next free slot → rating.
- `src/jobs/index.ts` — every §8 job is a plain function of `now` (tests call them directly); `src/worker.ts` schedules them with BullMQ.
- `src/notify/` — templates and the transactional outbox (WhatsApp / email / push with retries); every message is
  also an in-app `Notification` row.

## Tests

```bash
bash ../../infra/dev-db.sh   # needs the uh_test database and Redis db 1
npm test
```

Tests use real Postgres (`uh_test`, migrated in global setup, truncated before each test) and Redis db 1. They
cover every route's happy path plus role and cross-hospital checks (including an OpenAPI-driven matrix that calls
every route anonymously, as a customer and as hospital staff), every state-machine edge through the API, refund
windows and role caps, OTP limits / expiry / attempts, webhook signatures, 20 parallel bookings on one slot, ledger
balance and settlement totals. Override the targets with `TEST_DATABASE_URL` / `TEST_REDIS_URL`.

## Integration notes for the app lanes

- Every list answers `{ items, nextCursor }` (`nextCursor` is `null` when there is no next page). Pass it back as `?cursor=`.
- Desk: `GET /v1/desk/patients?phone=` is private by default: `exists`, a masked name (`R*** K***`) and only the family
  members who booked at this hospital. To see or add others the desk asks the customer for a code:
  `POST /v1/desk/patients/consent {phone, channel}` (WhatsApp, or the email on file) → `POST /v1/desk/patients/consent/verify
  {challengeId, code}` grants this hospital access for a year (audited). Consent codes can never sign anyone in.
  `POST /v1/desk/bookings` (optional `patientId`; `403 consent_required` for unlisted family on an existing account), `GET /v1/desk/bookings/by-code/:code` for the
  check-in QR (`UH:B4521` or `B4521`), `POST /v1/desk/bookings/:id/check-in | send-in | no-show | reschedule`.
- Schedule: `PUT /v1/hospital/providers/:id/schedule` answers `409 { error: { code: "affected_bookings", details: { bookings } } }`;
  repeat with `?apply=1` to cancel and refund them. `POST …/leave` and `POST /v1/doctor/leave` work the same way.
- Lab report: `POST /v1/lab/bookings/:id/report` takes `multipart/form-data` (`file` + `summary` JSON), or JSON with
  `fileKey` (from `POST /v1/uploads/presign`) or `fileBase64`.
- Admin console paths (`apps/admin/README.md`) are implemented as listed: per-action partner routes
  (`/go-live`, `/pause`, `/resume`, `/reject`, `/clear-review`, `PATCH …/commission`, `…/documents/:docId/verify|reject`),
  `POST /admin/support/threads/:id/messages`, `/resolve {note}`, `POST /admin/refunds {…, threadId?}`,
  `GET /admin/settlements?period=` → `{ periodFrom, periodTo, items, totals, periods, nextCursor }`,
  `POST /admin/settlements/:id/pay {utr?}` (a UTR records a bank transfer made outside the gateway),
  `GET /admin/settlements/gstr8.csv?period=`, `/tds.csv?period=`, `/:id/invoice.html`, `PUT /admin/settings {values, reason}`
  (GET returns the flat map), `PATCH /admin/users/:id {…, reason}`. Settlement lines carry `gstin`, `pan`,
  `taxablePaise`, `taxableRefundsPaise` and `invoiceNo` (`UH/CI/<FY>/<seq>`, per April–March year, fixed at creation).
  `POST /admin/bookings/:id/transition` returns the booking detail. Invoice supplier details come from `UH_LEGAL_NAME`,
  `UH_GSTIN`, `UH_ADDRESS`, `UH_SAC` (IGST until `UH_GSTIN` is set).

## Test hooks (end-to-end runs only)

Registered only when `NODE_ENV` is not `production` **and** `OTP_MODE=test` **and** `PAYMENTS_MODE=test`; otherwise they
404. Not in the OpenAPI spec and not authenticated, so never expose a test-mode server publicly.

- `POST /v1/test/clock {now}` moves the server clock (jobs, OTP expiry, slots, refund windows); `{}` resets it.
- `POST /v1/test/jobs/:name/run` runs `reminders`, `no-show-sweep`, `video-doctor-late`, `payment-expiry`,
  `settlement-weekly`, `follow-up-due` or `outbox` now.
- `POST /v1/test/reset-rate-limits` clears OTP send counters and Redis rate-limit buckets (pending codes stay valid).

## Deployment notes

- `TRUST_PROXY` (default `false`): set the number of proxy hops in front of the API (e.g. `1` behind one load balancer)
  or their IPs/CIDRs, so `X-Forwarded-For` is trusted only from them. `true` is refused.
- Refresh cookie `uh_refresh`: httpOnly, `SameSite=Lax`, `Secure` in production (override with `REFRESH_COOKIE_SECURE`),
  path `REFRESH_COOKIE_PATH` (default `/`), optional `REFRESH_COOKIE_DOMAIN` (e.g. `.urbanhealth.in` when web and API
  are on sibling subdomains). Web clients must call the API with credentials included.
- Postgres columns are naive UTC timestamps. Raw SQL must not compare them with `now()` directly (the session time
  zone may be Asia/Kolkata); use `now() AT TIME ZONE 'UTC'` or Prisma filters.

## Notes and known gaps

- `prisma migrate dev` will try to drop the raw-SQL search indexes and generated columns (Prisma cannot model them).
  Write new migrations with `prisma migrate diff … --script` and remove those lines, or edit the generated SQL.
- Seed diet videos use placeholder YouTube ids; replace them in the admin CMS.
- The video provider is a stub that issues signed room tokens; plug a real one (Daily, 100ms, Agora) into `VideoProvider`.
- `RazorpayGateway.payout` uses a direct Route transfer for the weekly net; confirm the exact payout flow with Razorpay
  and the CA (TDS rate is a setting, `tds_bps`).
- Settings are cached per process for up to 60 s; the admin route clears the cache on the instance that saved them,
  so other instances pick changes up within a minute. Refund windows, caps and the platform fee all come from settings.
- Customers cannot yet revoke a hospital's family-list access themselves (it expires after a year); add that to
  `/me/consents` if needed.
