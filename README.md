# Appointment Booking SaaS — Phase 1: Foundation

Read `docs/ARCHITECTURE.md` first — it's the design contract for the whole
system (tech choices, DB schema, API contracts, authz model, and the
availability algorithm in full).

This repo currently implements **Phase 1** per the spec's phased plan:
project setup, multi-tenant database, auth, RBAC, the availability engine
(fully unit-tested), the booking transaction with real double-booking
prevention, and internationalization with **Arabic as the platform's
principal/default language** (see `docs/ARCHITECTURE.md` §10) — new
businesses and new users default to Arabic, the booking-page/dashboard
copy is authored in Arabic first with French and English mirrors, and
Settings lets an owner change it. It does **not** yet include the
dashboard/calendar UI, the public booking page frontend, notification
delivery, or billing webhooks — those are Phases 2–6, and the architecture
doc explains exactly how each slots into the existing module structure.

## Run it locally

```bash
docker compose up -d                      # Postgres + Redis
cd apps/api
cp .env.example .env
npm install
npm run prisma:migrate                    # creates tables
psql "$DATABASE_URL" -f prisma/migrations/000_init/after_prisma_migrate.sql
npx tsx prisma/seed.ts                    # demo salon: "Belle Studio"
npm run dev                                # API on :4000
```

## Run the tests

```bash
cd apps/api
npm test
```

17 tests pass in this environment: 11 in `tests/availability.test.ts`
(full-day open slots, removing a booked slot, buffer collisions, employee
vacation, business closure, service too long to fit, lunch-break splitting,
min/max advance windows, multi-employee union) and 6 in `tests/i18n.test.ts`
(Arabic is the default/RTL locale, translation fallback goes to Arabic not
English, and all three locale files have identical key coverage).

## Language settings

- New businesses and new dashboard users default to **Arabic** (`ar`).
- `GET /api/v1/settings/locales` — list of supported languages, Arabic first.
- `PATCH /api/v1/businesses/:businessId/settings/locale` — change the
  business's default language (booking page + notifications).
- `PATCH /api/v1/users/me/locale` — change one dashboard user's own UI
  language, independent of the business default.

## Try the API

```bash
# Register + get a token
curl -X POST localhost:4000/api/v1/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"you@example.com","password":"SomethingLong123!","firstName":"A","lastName":"B"}'

# Public availability (no auth) — use ids from the seed script's output
curl "localhost:4000/api/v1/availability?businessId=<id>&serviceId=<id>&date=2026-08-25"

# Book (guest, no account needed)
curl -X POST localhost:4000/api/v1/appointments/book \
  -H "Content-Type: application/json" \
  -d '{"businessId":"...","employeeId":"...","serviceId":"...","startsAt":"2026-08-25T09:00:00.000Z","customer":{"firstName":"Mariem","lastName":"B.","phone":"+21620111111"}}'
```

## What to build next (in order, per the spec's phasing)

1. **Phase 2 remainder**: onboarding wizard API + employees/services CRUD
   modules (same pattern as `modules/appointments`), Next.js public booking
   page consuming `/api/v1/availability` and `/api/v1/appointments/book`.
2. **Phase 3**: dashboard shell, calendar view (day/week/month, drag-and-drop
   reschedule that re-calls `/availability` before saving), customer CRUD,
   analytics rollup queries.
3. **Phase 4**: `NotificationProvider` implementations (email/SMS/WhatsApp)
   behind the interface already described in the architecture doc, BullMQ
   worker for reminders and retries.
4. **Phase 5**: Stripe-shaped `PaymentProvider`, webhook handler that is the
   only writer of `Subscription.status`, plan-limit enforcement middleware.
5. **Phase 6**: `/admin/*` UI, Sentry wiring, E2E tests (Playwright) for the
   booking/onboarding/cancel/reschedule flows, deployment manifests.

Each of these is additive — no existing module needs to be rewritten to add
the next phase, which was the explicit constraint in the spec.
