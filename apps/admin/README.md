# Urban Health Admin console (`apps/admin`)

Internal console for the Urban Health team (`uh_ops`, `uh_support`, `uh_finance`, `uh_super`). React 19, Vite, TypeScript, React Router, TanStack Query and Table, react-hook-form with zod, Radix Dialog, date-fns-tz (Asia/Kolkata), Vitest and Testing Library.

The visual reference is `design/Admin*.dc.html`. Behaviour follows `docs/CONTRACT.md`. State machines and money maths are imported from `packages/shared` (`@uh/shared`) and are never re-implemented here.

## Run

```bash
npm install
npm run dev:mock        # http://localhost:5174 with the in-memory backend (no API needed)
npm run dev             # http://localhost:5174 against services/api (proxied /v1 → localhost:4000)
                        # API logins (OTP 123456): super +919000000001, ops …02, support …03, finance …04
npm test                # vitest
npx tsc --noEmit
npm run build
```

Environment variables (see `.env.example`):

| Var | Default | Meaning |
|---|---|---|
| `VITE_API_URL` | `/v1` in dev (proxied), else `http://localhost:4000/v1` | Base URL of `services/api` |
| `API_PROXY_TARGET` | `http://localhost:4000` | Where the dev server proxies `/v1` |
| `VITE_API_MOCK` | unset | `1` = use the in-memory fake backend |

### Mock sign-in

The code is always **123456**. Seeded staff:

| Email | Phone | Role |
|---|---|---|
| anita@urbanhealth.in | 98470 00001 | Super admin |
| rahul@urbanhealth.in | 98470 00002 | Operations |
| divya@urbanhealth.in | 98470 00003 | Support |
| karthik@urbanhealth.in | 98470 00004 | Finance |
| admin@periyarcare.example | 98470 00099 | Hospital admin (refused: staff only) |

A phone number ending in `0000` with WhatsApp simulates `channel_failed`, so the screen offers email instead. Resend opens after 30 s, there are 5 sends per hour, and 5 wrong codes lock the challenge.

## Screens

| Route | Who | What |
|---|---|---|
| `/sign-in` | all | OTP by email, or by phone over WhatsApp or email. Resend timer, tries left, lockout. Only `uh_*` roles get in. |
| `/` | all | Live operations: counts, stage strip, and alerts for late doctors, failed payments, clinic cancellations, review flags and support SLA. Polls every 15 s. |
| `/bookings` | all | Search by ID, patient or phone. Filters for date, hospital, type and status, synced to the URL. Cursor pagination and CSV export (ops, finance, super). |
| `/bookings/:id` | all | Timeline from BookingEvents (admin overrides are highlighted with their reason), payments, refunds, messages sent, money split (`partnerSplit`), force status (ops and super, with a required reason, limited to statuses in the booking's flow), and refunds within the role's cap. |
| `/support` | ops, support, super | Queues by status plus "Mine", SLA timers (first reply 15 min, follow-up 30 min), the Claude agent summary and transcript, assign or take over, reply, refund within cap, resolve. |
| `/partners`, `/partners/:id` | ops, finance, super | List by status and review flag. Detail has document verify or reject (with a note), go live (gated on checks), pause, clear the review flag (3 clinic cancellations in 7 days), and commission edit (finance and super). |
| `/settlements` | finance, super | Run a Mon–Sun period. Per-hospital lines for gross, commission, GST, TCS, TDS, refunds and net. Approve, hold with a reason, mark paid with a UTR, and download CSV. The page checks that totals add up. |
| `/refunds` | all (view) | Every refund, with status filter, search and pagination. |
| `/diet` | ops, super | Diet video CMS: create, edit, delete, publish or unpublish, with a YouTube link/id parser and an embedded preview. |
| `/users` | super | Invite, change role and disable or enable, each with a reason. You cannot change your own access, and at least one super admin stays active. |
| `/settings` | super | Platform fee, default commission, TDS, refund windows, and support and bot refund caps. Validated, and saved with a reason. |
| `/audit` | ops, finance, super | Audit log with entity, action and person filters, before/after values, and "load older". |

Every page has skeletons, an empty state, an error state with retry, confirm dialogs for irreversible actions, and toasts. Pages are keyboard accessible (native controls, labelled fields, focus rings, skip link, `role=tab` queues) and laid out down to 1024 px.

## Permissions

`src/lib/perm.ts` is the single map from capability to roles, and both the UI and the mock server use it. Refund caps are `uh_support` up to ₹2,000 (`DEFAULTS.supportAgentRefundCapPaise`) and no cap for finance and super. Ops cannot refund. Writes that need a reason: force transition, refund, document reject, go live, pause, clear review, commission, settlement hold, user role or status change, and settings.

## API

`src/api/endpoints.ts` is the typed client for `services/api/openapi.json`. `src/api/normalize.ts` maps the API's responses onto the console's view types. Every normaliser is idempotent, so the mock, which already speaks the view shape, passes straight through. `normalize.test.ts` uses payloads recorded from the seeded API.

**Request headers.** Every write sends an `Idempotency-Key`. The refresh token stays in the API's httpOnly cookie. Errors come back as `{ error: { code, message, field? } }`. Lists are `{ items, nextCursor }`, with at most 100 items per page.

**Refresh.** Only one refresh runs at a time, because refresh tokens rotate and a replayed token would end the session.

**Dev proxy.** `npm run dev` proxies `/v1` to `API_PROXY_TARGET`, which defaults to `http://localhost:4000`. That keeps the page same-origin, so the API's `CORS_ORIGINS` doesn't need 5174 and the `SameSite=strict` cookie works. Production uses `VITE_API_URL`.

**How the console's paths line up with the API:**

- Booking force transition: `POST /admin/bookings/:id/transition {to, reason}`. The response is the booking detail.
- Support: `POST /admin/support/threads/:id/assign`, `/reply {body}` and `/resolve {note}`. Each is followed by a refetch of the thread, because the API answers with the bare thread. The agent summary panel reads `thread.summary`.
- Partners:
  - Document review: `POST /admin/partners/:id/documents/:docId {status: verified|rejected, note}`
  - Status actions: `PATCH /admin/partners/:id {action: go_live|pause|resume|reject|clear_review_flag, reason}`
  - Commission: `PATCH /admin/partners/:id/commission {commissionBps, reason}`
  - Invite: `POST /admin/partners/invite {name, contactName?, email, phone, city, type}`
  - The mock serves these same paths, and `e2e/scripts/contract-diff.mjs` checks them against the API.
- Settlements:
  - `GET /admin/settlements?period=YYYY-MM-DD`. The API's periods are UTC instants with an exclusive end; the console shows inclusive IST dates.
  - `POST /admin/settlements/run {periodFrom}`, which covers Monday to the next Monday
  - `POST /admin/settlements/:id/approve`, `/hold {reason}` and `/pay {utr}`
- Tax exports:
  - `GET /admin/settlements/gstr8.csv?period=` and `GET /admin/settlements/tds.csv?period=` (real API)
  - `GET /admin/settlements/:id/invoice.html` for the per-row invoice
  - The combined invoice print-out and the mock's exports come from `src/lib/tax.ts`.
- Team: `GET /admin/users?role=` is called once per `uh_*` role, because the API lists every user.
- Settings: `GET /admin/settings` returns a flat map, from which the console picks its 8 keys. `PUT /admin/settings {values, reason}` sends those keys only.
- Audit: `GET /admin/audit?entity=<PascalCase>&actor=`. Entities are shown snake_case.

**Filtered in the browser:** the API has no action filter on audit and no `?q=` on refunds, so the console filters the current page.

**Derived in the browser:** the support SLA timer counts from the thread's `updatedAt`, and the booking commission rate comes from the first commission ledger entry. Both are worked out because the API doesn't send them.

**Shown from the API:**
- **Live operations:** payment failures, clinic cancellations, late doctors and review flags.
- **Bookings list:** payment status, lab test names and the customer phone (masked for finance).
- **Booking detail:** the customer, and messages sent with per-channel delivery status.
- **Partners:** a reject-application action, and the payout-account column when the list sends `bankLinked`.

## Mock backend

`src/api/mock/` holds a deterministic seed (`seed.ts`) and a router (`server.ts`) that enforces the same rules as the API.

- **Partners:** 3 live hospitals (Kochi ×2, Bengaluru) and 2 applicants.
- **Bookings:** about 60, covering every status. Each one walks the shared state machine. Notifications, payments and refunds come from `refundFor`.
- **Review flag:** Periyar has 3 clinic cancellations in the last 7 days.
- **Support:** 10 threads with bot transcripts across all queues.
- **Settlements:** last week's lines and the week before (paid). The amounts come from `partnerSplit` over completed bookings, minus refunds charged back.

All times are relative to "now", so the console looks live at any hour. The seeded YouTube ids are placeholders.

## Tests (`src/test`)

- `perm.test.ts`: the role matrix, refund caps and `checkRefund`.
- `mock-api.test.ts`:
  - the seed covers every status and every event is a legal `canTransition`
  - OTP resend, lockout and channel fallback
  - refund caps for support, finance and ops
  - force transition needs a reason, writes an event and an audit entry, rejects terminal or out-of-flow moves, and a clinic cancel refunds 100%
  - settlement lines equal the `partnerSplit` sums
  - the settlement run, approve, hold and pay lifecycle
  - support, partner, user and settings flows, and booking filters, cursor and CSV
- `tax.test.ts`:
  - GSTR-8, TDS and invoice totals tie to the settlement lines
  - TCS is 0.5% for taxable supplies and 0 for exempt ones
  - invoice numbers are sequential per financial year and stay stable on re-run
  - the financial year runs April to March
  - only finance and super get the exports
  - the printable invoice HTML is escaped
- `pages.test.tsx`:
  - every route renders for a super admin
  - role-based nav and the guard page
  - the force-status dialog blocks submit without a reason
  - the refund dialog enforces the ₹2,000 support cap
  - OTP sign-in, tries left, and refusal of hospital accounts

## Tax exports (finance and super)

`src/lib/tax.ts` builds these from settlement lines, which are sums of the shared `partnerSplit`, using rates from `DEFAULTS`. The Settlements page buttons are finance and super only (`settlements.tax`).

- **Export TCS (GSTR-8):** partner GSTIN, gross supplies, returns, net taxable, TCS at 0.5%, and a total row. Exempt healthcare lines show TCS ₹0 and are labelled as exempt (contract §6).
- **TDS report (194-O):** partner PAN, gross, rate `DEFAULTS.tdsBps`, TDS, and a total row.
- **Commission invoices:** one per hospital per settlement, showing commission plus 18% GST. The GST is CGST+SGST when Urban Health and the partner are in the same state, and IGST otherwise. It opens as printable HTML with one invoice per A4 page; **Print or save as PDF** turns it into a PDF. Each row also has its own **Invoice** button.
- A "Tax for this period" card checks that TCS, TDS and invoice GST tie to the lines, and flags a missing GSTIN or PAN.

Supplier details come from `VITE_UH_LEGAL_NAME`, `VITE_UH_GSTIN`, `VITE_UH_ADDRESS` and `VITE_UH_SAC` (default 996211). The CA must confirm these. Until `VITE_UH_GSTIN` is set, invoices show IGST.

## Not built yet

- **Document files in mock mode:** the mock has no files, so the partners screen shows "File on S3". The real API returns signed URLs and the screen shows **View file**.
