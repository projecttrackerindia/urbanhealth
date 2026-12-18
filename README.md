# Urban Health Next

Booking marketplace for doctors (clinic and video), lab tests (at the lab or home collection) and dietitians, with partner hospitals and labs. The rules every part follows are in [`docs/CONTRACT.md`](docs/CONTRACT.md); the screens in `design/*.dc.html` are the visual authority.

## What is in each folder

| Folder | What it is | Stack |
|---|---|---|
| `packages/shared` | Zod schemas, enums, booking state machines, money maths (paise) shared by every app | TypeScript, Vitest |
| `services/api` | The `/v1` API, background jobs (BullMQ worker), Prisma schema, migrations and seed | Node 22, Fastify 5, Prisma 6, Postgres 16, Redis 7 |
| `apps/mobile` | Customer app: search, book, pay, reports, diet, support chat | Expo (React Native), expo-router |
| `apps/web` | Partner web app: hospital admin, front desk, doctor, lab, collector (`/hospital`, `/desk`, `/doctor`, `/lab`) | React 19, Vite |
| `apps/admin` | Urban Health ops, support and finance console | React 19, Vite |
| `apps/site` | Public website urbanhealth.in (home, doctors, lab tests, diet, partners, help, legal) | Astro, static HTML |
| `e2e` | End-to-end API scenarios and browser tests across all apps | Vitest, Playwright |
| `infra` | Local databases, Dockerfiles, full docker compose, `.env.example` | Docker, nginx |
| `design` | Screen designs | |
| `docs` | Build contract | |

CI lives at `.github/workflows/ci.yml` and runs on every push and pull request to `main`.

## Run it locally

You need Node 22 and npm. Each package installs on its own (there is no workspace root).

### 1. Databases

Pick one:

```bash
# Without Docker (Postgres and Redis binaries installed on the machine)
bash infra/dev-db.sh
# prints DATABASE_URL=postgresql://uh@127.0.0.1:54329/uh  REDIS_URL=redis://127.0.0.1:63790

# With Docker: Postgres on 5432, Redis on 6379, Mailpit on 1025 (SMTP) and 8025 (web UI)
docker compose -f infra/docker-compose.yml up -d
# DATABASE_URL=postgresql://uh:uh@localhost:5432/uh  REDIS_URL=redis://localhost:6379  SMTP_URL=smtp://localhost:1025
```

### 2. API

```bash
cd packages/shared && npm install && cd -
cd services/api
cp ../infra/.env.example .env      # then set DATABASE_URL and REDIS_URL from step 1
npm install                         # also runs prisma generate
npm run migrate                     # prisma migrate deploy
npm run seed                        # demo hospitals, doctors, lab tests, customers and bookings
npm run dev                         # http://localhost:4000, OpenAPI at /docs, /healthz, /readyz
```

In test mode (`OTP_MODE=test`, the default) no message is sent and every sign-in code is `123456`.

### 3. Front ends

```bash
cd apps/web    && npm install && npm run dev        # partner app  http://localhost:5173  (npm run dev:mock = no API)
cd apps/admin  && npm install && npm run dev        # admin        http://localhost:5174
cd apps/mobile && npm install && npm start          # Expo; press w for web  (npm run start:mock = no API)
cd apps/site   && npm install && npm run dev        # website      http://localhost:4321
```

### Everything in Docker

```bash
cd infra
cp .env.example .env            # optional
docker compose -f docker-compose.full.yml up --build
docker compose -f docker-compose.full.yml exec api node dist/seed.js   # demo data, once
```

| Service | URL |
|---|---|
| API | http://localhost:4000 (docs at `/docs`) |
| Partner web | http://localhost:5173 |
| Admin | http://localhost:5174 |
| Website | http://localhost:4321 |
| Mailpit (all emails) | http://localhost:8025 |

The API container runs `prisma migrate deploy` before it starts. A separate `worker` container runs the jobs (reminders, no-show sweep, payment expiry, weekly settlements, outbox).

Images on their own (build from the repo root):

```bash
docker build -f infra/Dockerfile.api -t uh-api .
docker build -f infra/Dockerfile.web-static --build-arg APP=web   --build-arg VITE_API_URL=https://api.urbanhealth.in/v1 -t uh-web .
docker build -f infra/Dockerfile.web-static --build-arg APP=admin --build-arg VITE_API_URL=https://api.urbanhealth.in/v1 -t uh-admin .
docker build -f infra/Dockerfile.web-static --build-arg APP=site  --build-arg SITE_URL=https://urbanhealth.in --build-arg PUBLIC_PARTNER_APP_URL=https://partners.urbanhealth.in -t uh-site .
```

The web images serve on port 8080 as a non-root nginx user, with `/healthz`. `web` and `admin` fall back to `index.html` for client routes; `site` serves its prerendered pages and `404.html`.

## Tests

| Package | Commands |
|---|---|
| `packages/shared` | `npm run typecheck` · `npm test` |
| `services/api` | `npm run typecheck` · `npm test` (needs `DATABASE_URL` pointing at a test database, e.g. `.../uh_test`) |
| `apps/web`, `apps/admin` | `npm run typecheck` · `npm test` · `npm run build` |
| `apps/mobile` | `npm run typecheck` · `npm test` · `npx expo export --platform web` |
| `apps/site` | `npm run typecheck` · `npm test` (builds, then checks every internal link, anchor, SEO tag and the refund wording) |
| `e2e` | `npm run test:api` · `npm run test:ui` · `npm run test:ui:mock` · `npm run all` |

CI (`.github/workflows/next.yml`) runs install, typecheck, test and build for `packages/shared`, `services/api`, `apps/web`, `apps/admin`, `apps/site` and `apps/mobile`, each as its own job, with Postgres 16 and Redis 7 services. A step is skipped when the package has no such script.

## Going live

Set these in the production environment (never in the repo). Every variable is listed with comments in [`infra/.env.example`](infra/.env.example).

1. **Secrets.** Set long random values for `JWT_SECRET`, `OTP_PEPPER` and `FILE_SIGNING_SECRET` (`openssl rand -base64 48`). The API refuses to start in production with the dev JWT secret. Set `NODE_ENV=production`, `PUBLIC_BASE_URL` and `CORS_ORIGINS` to the real domains.

2. **WhatsApp sign-in codes and messages (Meta WhatsApp Cloud API).**
   - In Meta Business Manager, create a WhatsApp Business account and add and verify the business phone number.
   - Create an **Authentication** message template named `uh_otp` (category Authentication, with a copy-code button) and wait for approval. Create the other utility templates (booking confirmed, reminders, report ready, refund sent and so on) the same way.
   - Create a **system user** with access to the WhatsApp account and generate a **permanent token** with `whatsapp_business_messaging` permission.
   - Set `WA_PHONE_NUMBER_ID`, `WA_TOKEN`, optionally `WA_API_VERSION` and `WA_OTP_TEMPLATE`.

3. **Email (SMTP, Gmail or Google Workspace).**
   - In Google Workspace, use a sender mailbox such as `no-reply@urbanhealth.in`, turn on 2-step verification and create an **App password**. Or use Workspace's SMTP relay, or another provider (SES, Postmark, SendGrid).
   - Set `SMTP_URL=smtps://no-reply%40urbanhealth.in:APP_PASSWORD@smtp.gmail.com:465` and `MAIL_FROM="Urban Health <no-reply@urbanhealth.in>"`.
   - Add SPF, DKIM and DMARC records for the domain so emails are not marked as spam.
   - Then set `OTP_MODE=live`. The API checks at start-up that the WhatsApp and SMTP values are present.

4. **Payments (Razorpay Route).**
   - Activate the Razorpay account and ask Razorpay to enable **Route**. Each hospital becomes a linked account during onboarding; only its linked-account id is stored, never bank numbers.
   - Generate API keys (start with `rzp_test_` keys, then switch to `rzp_live_`). Set `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` on the API, and the public `EXPO_PUBLIC_RAZORPAY_KEY_ID` in the mobile build.
   - Add a webhook to `https://<api-domain>/v1/payments/razorpay/webhook` for payment, refund and transfer events, with a secret in `RAZORPAY_WEBHOOK_SECRET`.
   - Set `PAYMENTS_MODE=live` (and `EXPO_PUBLIC_PAYMENTS_MODE=live` in the app). Have the CA confirm the TDS rate (`tds_bps`) before launch.

5. **Support bot (Anthropic).** Create an API key in the Anthropic Console and set `ANTHROPIC_API_KEY`, optionally `SUPPORT_MODEL` and `SUPPORT_BOT=anthropic`. Without a key the bot uses canned answers and hands off to a person.

6. **File storage (S3).**
   - Create a **private** bucket in `ap-south-1` (block all public access, default encryption on). Reports and documents are only opened through 5-minute signed URLs.
   - Give the API an IAM role or user limited to `s3:GetObject`, `s3:PutObject` and `s3:DeleteObject` on that bucket, plus CORS on the bucket for the partner web origin (document uploads use presigned PUT).
   - Set `STORAGE=s3`, `S3_BUCKET`, `S3_REGION`, and `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` unless using a role. `S3_ENDPOINT` is only for S3-compatible stores.

7. **Front ends and website.** Build `web` and `admin` with `VITE_API_URL=https://<api-domain>/v1`, the mobile app with `EXPO_PUBLIC_API_URL`, and the site with `SITE_URL=https://urbanhealth.in` and `PUBLIC_PARTNER_APP_URL=<partner app origin>`. Before launch, replace the placeholders on the site: launch cities and contact emails (`apps/site/src/data/site.ts`), meal-prep YouTube links (`apps/site/src/data/catalog.ts`), app-store links, and have a lawyer review the privacy policy, terms and refund policy (currently marked "Draft").

8. **Database and jobs.** Use managed Postgres 16 and Redis 7 with backups. Run the API image (it migrates on start) and at least one `worker` container (`node dist/worker.js`, `RUN_MIGRATIONS=0`). Point health checks at `/healthz` and `/readyz`.
