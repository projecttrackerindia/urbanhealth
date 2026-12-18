# Urban Health — customer app (`apps/mobile`)

Expo SDK 58 (React Native 0.88) + TypeScript + expo-router. Book doctors (clinic or video), lab tests (home collection or at the lab) and dietitian calls; Diet tab with meal-prep videos that open YouTube; reports, prescriptions, notifications and support chat.

Binding docs: `../../docs/CONTRACT.md` (API + rules) and `../../packages/shared` (state machines, `STATUS_LABEL`, money / refund rules — imported as `@uh/shared`, never re-implemented). Visual authority: `../../design/*.dc.html`.

## Run it

```bash
cd apps/mobile
npm install
npm run start:mock          # in-memory fake backend, no server needed  (EXPO_PUBLIC_API_MOCK=1)
# or, against the real API lane:
EXPO_PUBLIC_API_URL=http://<your-lan-ip>:4000/v1 npx expo start
```

Scan the QR code with **Expo Go** (Android) or the Camera app (iOS). Press `w` for the web build.
On a phone, `localhost` is the phone itself — use your computer's LAN IP in `EXPO_PUBLIC_API_URL`.

### Mock mode (`EXPO_PUBLIC_API_MOCK=1`)

`src/api/mock/server.ts` is a fake backend that implements every route the app uses, following CONTRACT §3–§7:
it drives every status change through `canTransition()` from `@uh/shared`, prices with `quote()`, refunds with `refundFor()`,
enforces OTP rules (5 min validity, 5 tries, 30 s resend, 5 sends/hour), idempotency keys, slot capacity, free follow-ups,
reschedule limits and the 10-minute video waiting room. Seed data: hospitals, doctors, dietitians and a lab in Kochi and Bengaluru.

| Try | Do this |
|---|---|
| Existing user with bookings, reports, family | phone **98765 43210** (or email `priya.menon@gmail.com`) |
| New user → profile setup | any other valid mobile number |
| WhatsApp failure → email fallback | any number ending in **0000** |
| OTP code | always **123456** (shown on screen in mock mode) |
| Video consult | Bookings → Dr. Meera Nair → Waiting room (the doctor "joins" after ~5 s) |
| Live lab tracking | Bookings → Full body checkup (collector on the way, ETA counts down) |
| Free follow-up | Book Dr. Fathima Rasheed for **Mother** (seen 3 days ago) |
| Hospital access | Profile → Hospitals with access to your family list (2 seeded grants) |

Mock data lives in memory: it resets when the app reloads (a seeded user's session survives the reload).

## Environment variables

See `.env.example`. All are `EXPO_PUBLIC_*` and inlined at build time.

| Var | Default | Meaning |
|---|---|---|
| `EXPO_PUBLIC_API_URL` | `http://localhost:4000/v1` | API base URL |
| `EXPO_PUBLIC_API_MOCK` | off | `1` = in-memory mock backend |
| `EXPO_PUBLIC_PAYMENTS_MODE` | `test` | `test` → `POST /v1/payments/test/complete`; `razorpay` → native Razorpay Checkout |
| `EXPO_PUBLIC_RAZORPAY_KEY_ID` | — | Razorpay key id (the API also returns `keyId` per order) |

## Scripts

```bash
npm test                    # jest-expo + @testing-library/react-native
npm run typecheck           # tsc --noEmit
npm run export:web          # npx expo export --platform web (proves the bundle compiles)
```

Tests cover: the OTP input (auto-advance, paste/autofill, backspace, no gaps), the cancel refund preview (≥4 h / 1–4 h / <1 h /
nothing paid), the price quote (online, pay at clinic, free follow-up), search filters + debounce, the API client's
refresh logic (single-flight refresh, retry with the same Idempotency-Key, sign-out on failure), and the mock backend's
state transitions (payment, cancel, reschedule, video room, lab flow with role checks, free follow-up).

## Layout

```
src/app/            expo-router routes
  (auth)/           welcome, sign-in, otp-whatsapp, otp-email        (only when signed out)
  profile-setup     new users                                         (signed in, profile incomplete)
  (app)/(tabs)/     Home, Bookings, Diet, Reports, Profile            (signed in)
  (app)/…           search, provider/[id], book/review, book/confirmed, booking/[id] (+ /cancel sheet, /video),
                    prescription/[id], lab, notifications, support, profile/*, diet/preferences, diet/video/[id]
src/api/            wire.ts (real API shapes, from services/api/openapi.json + @uh/shared zod), adapt.ts (wire → view models),
                    types.ts (view models), client.ts (auth refresh, idempotency, errors), endpoints.ts, hooks.ts, mock/ (speaks the wire format)
src/auth/store.ts   zustand session; tokens in expo-secure-store (localStorage on web)
src/theme/tokens.ts every colour, gradient, radius, shadow and font
src/strings.ts      all user-facing copy (one file, ready for more languages)
src/lib/            time (IST), payments adapter, video/VideoRoom adapter, notifications, deep links, files, network
src/components/     UI kit (Txt, Button, Card, Chip, Segmented, Sheet, Timeline, OtpInput, states: skeleton/empty/error/offline)
src/features/       screen-level pieces (booking quote + refund preview, search filters, diet, forms)
```

Metro resolves `@uh/shared` from `../../packages/shared` (`metro.config.js`: `watchFolders` + `extraNodeModules`); TypeScript and Jest use the `paths` in `tsconfig.json`.

## Deep links and push

Scheme `urbanhealth://` (and `https://urbanhealth.in/app/…`): `booking/:id`, `booking/:id/video`, `prescription/:id`, `provider/:id`,
`reports`, `notifications`, `support`. Push taps route with the same rules (`data.path`, else `bookingId` / `prescriptionId` / `reportId`
/ `providerId`) — see `src/lib/links.ts` and `src/lib/notifications.ts`. Push tokens are sent to `POST /devices`; they need a
development build with an EAS `projectId` (Expo Go on Android cannot receive remote push).

## Stubbed / to plug in

- **Video SDK** — `src/lib/video/VideoRoom.ts` defines the `VideoRoom` interface. `TestVideoRoom` simulates the doctor joining.
  Add the real SDK as another implementation and return it from `createVideoRoom(provider)` (the provider comes from
  `GET /bookings/:id/video-token`). The camera preview is a placeholder surface until then.
- **Razorpay** — `react-native-razorpay` is behind `src/lib/payments.ts`. It is a native module, so it only works in a
  development build with `EXPO_PUBLIC_PAYMENTS_MODE=razorpay`; Expo Go, web and test-mode orders use the test gateway.
- **Saved payment methods** — Profile → Payment methods is an information screen until Razorpay customer tokens exist.
- **Check-in QR** encodes `UH:<code>:<bookingId>`; align with the front-desk scanner format when that lane defines it.
- **Mock diet videos** have no YouTube id, so "Play on YouTube" opens a YouTube search for the dish; real ids come from `DietVideo.youtubeId`.
- **API alignment** — the client follows `services/api/openapi.json` and the route sources. Fields the customer DTOs don't carry
  are derived (lab test names/fasting via `GET /labs/tests/:id`, partner hospitals from `/search`, the sample diet week from
  `/diet/videos` when no dietitian plan exists) or omitted (collector name/phone, queue position, processing lab reports).
- **Hospital access** — Profile → Privacy and consent → `GET/DELETE /me/hospital-access` (list, revoke with confirmation).
