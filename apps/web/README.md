# Urban Health — partner web (`apps/web`)

React 19 + Vite + TypeScript app for hospital partners: hospital admins, front desk, doctors and dietitians, lab staff and home-collection collectors.
The Urban Health admin console (`apps/admin`) and the public website (`apps/site`) are separate apps.

## Run

```bash
npm install
npm run dev:mock      # standalone, in-memory fake backend (no API needed)
npm run dev           # against the real API at VITE_API_URL (default http://localhost:4000/v1)
npm test              # Vitest + Testing Library
npx tsc --noEmit      # typecheck
npm run build         # typecheck + production build
```

Env (`.env.example`): `VITE_API_URL`, `VITE_API_MOCK=1`.

### Mock mode sign-in

The OTP code is always `123456`. The sign-in screen lists the demo accounts:

| Role | Login |
|---|---|
| Hospital admin (live hospital) | `admin@lakeshore.in` |
| Hospital admin (draft, mid-onboarding) | `admin@fortwellness.in` |
| Front desk | `desk@lakeshore.in` |
| Doctor | `anil@lakeshore.in` |
| Dietitian | `ann@lakeshore.in` |
| Lab staff | `lab@lakeshore.in` |
| Home collector | `collector@lakeshore.in` |

To try a failed WhatsApp send, use `+91 98110 00005` with WhatsApp. For walk-in privacy: `9900011109` is an account that has never visited (masked; consent needed). `9900011101` shows members seen here, and one family member is hidden. Mock data is reseeded each day and kept in `sessionStorage` for the tab, so reloads keep your changes.

## Structure

```
src/
  api/        http.ts (base URL, in-memory access token, refresh via httpOnly cookie, Idempotency-Key, mock switch)
              endpoints.ts (one typed function per CONTRACT §7 route) · types.ts
  mock/       db.ts (seed: 4 hospitals, 14 providers, 25 lab tests, ~145 bookings across every state, settlements)
              server.ts (route handlers; every state change goes through the shared canTransition())
  components/ ui.tsx (Button, Chip/StatusChip, Field, Dialog, ConfirmDialog, skeletons, empty/error), DataTable (TanStack Table, sticky header, sort), toast, bookings widgets
  layout/     Shell (navy sidebar, mobile top bar), guards (RequireRole → /signin or 403)
  lib/        format (Asia/Kolkata via date-fns-tz, paise), roles, settlement (sums shared partnerSplit), useUrlState (URL-synced filters + cursor), video adapter
  pages/      hospital/* · desk/* · doctor/* · lab/*
  styles/theme.css   all design tokens as CSS variables
  strings.ts  shared copy
```

Business rules come from `packages/shared` (Vite/TS alias `@uh/shared`): `nextStatuses()` decides which action buttons appear, `canTransition()` is enforced by the mock, `STATUS_LABEL` labels the chips, and `partnerSplit` drives settlement totals.

## Routes and roles

| Path | Roles |
|---|---|
| `/hospital` (dashboard, onboarding, doctors, schedule, bookings, lab-tests, staff, payouts) | hospital_admin |
| `/desk`, `/desk/calendar`, `/desk/patients`, `/desk/billing` | front_desk, hospital_admin |
| `/doctor`, `/doctor/consult/:id`, `/doctor/leave` | doctor, dietitian |
| `/lab` | lab_staff, hospital_admin |
| `/lab/collector` | collector, lab_staff |

Signed-out users go to `/signin?next=…`. Any other role, including `uh_*` (who use the admin console) and `customer`, gets the 403 page.

## API alignment

The client in `src/api/endpoints.ts` follows `services/api/openapi.json` and its route handlers. Wire shapes are in `src/api/wire.ts`, and each response is adapted to the UI's view types in one place. The mock (`src/mock/server.ts`) serves the same wire format, error codes and rules.

Mismatches resolved when aligning:
- **Wrapped responses.** Lists are `{items, nextCursor}`, where the cursor is the last id and `limit` must be ≤ 100. Desk, doctor and lab actions return `{booking}`. Walk-in returns `{booking, customerCreated}`. Slots come as `{date, slots[{available,…}]}`.
- **Booking DTO.** It carries `patient`, `provider`, `hospital`, `labTests`, `notes`, `paidAtClinic` and `nextActions`. Desk, doctor and lab add `customerPhone`, `canSeeHistory`, `patientDob`, `collector` and `address`. `paid` and age are derived.
- **Dashboard.** `/hospital/dashboard` has only totals. The doctors-today table and the lab and payout cards are composed from providers and schedules, `/desk/queue`, `/lab/bookings` and `/hospital/payouts`.
- **Schedule and leave.** GET returns `{week, leaves}` and PUT takes `{week}`. There is no separate leave list. 409 `affected_bookings` rows are `{id, code, startsAt, mode, status, patientName}`. Doctor leave also returns a 409 without `?apply=1`.
- **Onboarding.** Each `PUT /hospital/onboarding/:step` is fully validated (OnboardingStep1–6), so "Save for later" keeps a draft on the device. Uploads go `POST /uploads/presign` → PUT → `POST /hospital/documents`. Step 5 is GSTIN and PAN only: Urban Health links the bank account, and no account number is ever sent. Step 1 includes the first branch.
- **Staff.** Use `POST /hospital/staff/:id/disable` and `/enable`. The list filters only by `role`; text and status filtering happen in the client.
- **Providers.** No status filter server-side, so it is filtered in the client. Hospital bookings have no doctor filter, so that filter was removed.
- **Check-in.** Takes `{paidAtClinic: boolean}`; the payment method is not recorded.
- **Lab.** Collectors come from `/lab/collectors`. The report summary is `{inRange, flagged: count, flaggedTests[]}`. `report_ready` only happens by upload.
- **Collector view.** `/lab/collector/today` is collector-only, so lab staff no longer see it.
- **Error codes.** `no_share_grant` (history), `too_many_attempts` and `otp_expired` (OTP), `already_written` (a prescription or diet plan is one per booking), `out_of_scope` (another hospital).
- **Since added by the API and wired in:**
  - `extraToken` lets a walk-in join a fully booked doctor today, after the booked patients.
  - Check-in takes a payment method (`cash`, `upi` or `card`).
  - Step 5 takes bank details, sent once and never kept on the client; only the bank name and last 4 digits are shown after.
  - Server-side drafts (`PUT …?draft=1`) replace on-device drafts.
  - Providers can be filtered by status, and hospital bookings by doctor (`providerId`).
  - The leave list `GET …/leave` marks leave that has started, which can't be removed (`leave_started`).
  - The collector's Arrived step is now a real `collector_arrived` status.
- **Desk Calendar / Patients / Billing.** These were built before the API routes existed, using the shapes in `src/api/wire.ts` (the mock implements them):
  - `GET /desk/calendar?from&to&providerId` returns `{from, to, items: Booking[], schedules: [{providerId, week}]}`, at most 31 days.
  - `GET /desk/patients/recent?q=` returns `{items: [{id, name, relation, gender, dob, customerPhone, visits, lastVisitAt, nextBookingAt}], nextCursor}`, only people who booked at this hospital.
  - `GET /desk/billing?date=` returns `{date, totals: {collectedPaise, cashPaise, upiPaise, cardPaise, pendingPaise, onlinePaise}, items: [...]}`.
- **Walk-in privacy.** `GET /desk/patients` shows a masked name and only family members seen at this hospital. "Ask customer for access" sends `POST /desk/patients/consent` and then `/verify` with a 6-digit code, with resend after 30s and an email fallback. Access lasts 12 months, per hospital. A 403 `consent_required` from booking opens that step.

## Stubbed

- **Video:** `lib/video.ts` defines a `VideoAdapter` interface with a stub implementation until a provider is chosen.
- **Mock CSV:** statements are generated by the mock. The real API serves `statement.csv`.
