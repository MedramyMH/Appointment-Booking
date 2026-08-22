# Appointment Booking SaaS — Architecture

This document is the contract for the whole system. Phase 1 code in this repo
implements the sections marked **[Phase 1]**. Everything else is designed now
so later phases slot in without touching the core.

---

## 1. Technology choices (and why)

| Layer | Choice | Why |
|---|---|---|
| Language | TypeScript everywhere | one type system across API, availability engine, and frontend; catches tenant-id/role mistakes at compile time |
| API runtime | Node.js + Fastify | faster and lighter than Express at scale, first-class schema validation (JSON Schema/TypeBox) which we need for consistent API contracts |
| ORM / DB | PostgreSQL + Prisma | relational integrity (FKs, constraints) is non-negotiable for a booking engine; Postgres `EXCLUDE` constraints + row locking give us real double-booking prevention, not just app-level checks |
| Auth | JWT access token (short-lived) + rotating refresh token, argon2 password hashing | stateless horizontal scaling; argon2id resists GPU cracking better than bcrypt at scale |
| Background jobs | BullMQ on Redis | notification retries, reminder scheduling, subscription expiry checks |
| Caching | Redis | availability read-through cache (short TTL, invalidated on write), session/rate-limit store |
| Frontend | Next.js (App Router) + React + Tailwind | SSR for the public booking page (SEO, fast first paint on mobile 3G), same codebase can render dashboard as SPA-like client components |
| i18n | Key-based JSON bundles per locale (`src/i18n/locales/{ar,fr,en}.json`), **Arabic is the source/principal locale** — every key is authored in Arabic first and mirrored in French/English; lookups fall back to Arabic (never English) when a key or locale is missing | required from day 1 per spec (FR/AR/EN, RTL); Arabic as default matches the primary market |
| Payments | Stripe-shaped abstraction (`PaymentProvider` interface) | server never trusts client-reported payment state; webhooks are the source of truth |
| Notifications | Provider interface (`NotificationProvider`) with Email (Postmark/SES), SMS (Twilio), WhatsApp (Meta Cloud API) implementations behind one queue | swapping/adding a channel never touches domain code |
| Infra | Docker Compose for dev; target deploy = containers behind a load balancer, managed Postgres (read replica for analytics later), managed Redis | horizontally scalable stateless API |
| Observability | Pino structured logs + request-id middleware, Sentry-shaped error hook, `/health` and `/health/db` endpoints | traceable business events, cheap to wire real Sentry/Datadog later |

---

## 2. Multi-tenancy model **[Phase 1]**

**Strategy: shared database, shared schema, `business_id` on every tenant-scoped
row, enforced at three layers:**

1. **Database**: every tenant table has a non-nullable `business_id` FK with an
   index. Postgres Row-Level Security (RLS) policies are enabled per table as
   defense-in-depth (`business_id = current_setting('app.current_business_id')`),
   set via a transaction-scoped `SET LOCAL` on every request.
2. **ORM/query layer**: a `TenantContext` is required to construct any
   repository; there is no code path that queries `Appointment` or `Customer`
   without a `business_id` filter. Repositories are generated wrappers, not
   raw Prisma calls scattered through route handlers.
3. **API middleware**: `resolveTenant` → `authenticate` → `authorize` →
   `loadResource` runs on every protected route (see §5). A resource fetched
   by id is re-checked against the authenticated user's `business_id` before
   it's returned (prevents IDOR even if the id is guessable).

This is why entities like `Employee`, `Service`, `Appointment`, `Customer`,
`Location`, `WorkingSchedule` all carry `business_id`, while `Plan`, `Feature`,
and `User` (global identity) do not.

---

## 3. Database schema **[Phase 1 — implemented in `apps/api/prisma/schema.prisma`]**

Entity groups:

- **Identity**: `User`, `BusinessMember` (join of User↔Business with `role`),
  `Role` (enum-backed, extensible via a table for custom roles later)
- **Tenant**: `Business`, `Location`
- **Catalog**: `ServiceCategory`, `Service`, `Employee`, `EmployeeService`
- **Availability**: `WorkingSchedule`, `ScheduleException` (holidays, vacations,
  extra days, temporary closures — one model, a `type` enum), `BlockedPeriod`
- **Booking**: `Customer`, `Appointment`, `AppointmentStatusHistory`
- **Comms**: `NotificationTemplate`, `Notification`
- **Billing**: `Plan`, `Feature`, `PlanFeature`, `Subscription`, `Payment`
- **Platform**: `AuditLog`

Key constraints that do real work (not decorative):

- `Appointment (employee_id, starts_at, ends_at)` — no native Postgres
  range-overlap unique constraint via Prisma yet, so Phase 1 adds a raw SQL
  migration: `EXCLUDE USING gist (employee_id WITH =, tstzrange(starts_at, ends_at) WITH &&) WHERE (status NOT IN ('cancelled'))`.
  This makes double-booking **impossible at the database level**, independent
  of application bugs.
- `EmployeeService(employee_id, service_id)` unique — an employee can't be
  attached to the same service twice, and the booking engine uses this table
  to filter which employees are even offered for a given service.
- All `business_id` columns are indexed; composite indexes on
  `(business_id, starts_at)` and `(employee_id, starts_at)` back the
  availability query and the calendar view.

Full schema is in `prisma/schema.prisma` — treat that file as the source of
truth over this summary.

---

## 4. Authorization model **[Phase 1]**

Roles (per `BusinessMember.role`, plus a separate global `User.isSuperAdmin`):

`SUPER_ADMIN` (platform, not tied to a business) → `OWNER` → `MANAGER` →
`EMPLOYEE`. Customers are **not** `User` rows unless they opt into an account;
guest bookings create a `Customer` row keyed by `(business_id, phone)` with no
login.

Every protected route declares a required permission, not a role directly
(e.g. `appointments:write`, `billing:manage`). Roles map to permission sets in
one table (`ROLE_PERMISSIONS`) so "Manager can do X but not billing" is a data
change, not a code change. Middleware order, always:

```
resolveTenant (from subdomain/slug or header)
  → authenticateUser (verify JWT)
  → requireMembership (user belongs to this business_id)
  → requirePermission('appointments:write')
  → loadOwnedResource (if :id in route, re-check business_id match)
  → handler
```

`SUPER_ADMIN` routes live under a completely separate route prefix
(`/admin/*`) with their own middleware chain — they never share a handler
with tenant routes, so there's no risk of a permission-check bug leaking
cross-tenant data through the "normal" API.

---

## 5. The availability engine **[Phase 1 — implemented, unit-tested, isolated]**

Lives at `apps/api/src/core/availability/` as a **pure, framework-free
module** — no Fastify, no Prisma imports inside it. It takes plain data in,
returns plain data out, so it's independently unit-testable and reusable from
a background job, a CLI, or a future GraphQL layer without change.

### Inputs
```ts
computeAvailableSlots({
  date: LocalDate,               // the day being queried, in business timezone
  timezone: string,               // IANA tz, e.g. "Africa/Tunis"
  service: { durationMin, bufferBeforeMin, bufferAfterMin },
  slotIntervalMin: number,        // 15 / 30 / 60
  businessHours: Interval[],      // that day's open intervals, already resolved
  employeeCandidates: {
    employeeId: string,
    workingIntervals: Interval[],     // that day's working hours for this employee
    existingAppointments: Interval[], // busy ranges (already includes buffers)
    blockedPeriods: Interval[],       // vacations / days off / ad-hoc blocks
  }[],
  bookingRules: {
    minAdvanceMinutes: number,
    maxAdvanceDays: number,
  },
  now: Instant,
})
```

### Algorithm (per employee candidate, then merged)
1. Intersect business hours ∩ employee working hours ∩ NOT(blocked periods)
   → that employee's raw free intervals for the day.
2. Walk the free intervals in `slotIntervalMin` steps. For each candidate
   start `t`, the *occupied* window to check is
   `[t - bufferBefore, t + duration + bufferAfter]`.
3. Reject `t` if that window overlaps any existing appointment interval
   (already buffer-expanded when loaded) or falls outside the free interval.
4. Reject `t` if `t < now + minAdvanceMinutes` or `t > now + maxAdvanceDays`.
5. Collect valid `t` per employee. If the customer didn't pick an employee,
   union across all candidates and tag each slot with which employee(s) can
   take it, then the booking step picks (or auto-assigns) one.
6. All interval math is done in UTC `Instant`s after localizing that day's
   wall-clock hours via the IANA timezone (so DST transitions are handled by
   the timezone library, never by hand-rolled offset math — this is exactly
   the DST edge case called out in the spec).

### Concurrency / race safety
Computing slots is read-only and can be cached (Redis, ~5s TTL, invalidated
on any write to that employee/day). **Booking is not** — it always re-checks
inside a DB transaction:

```
BEGIN
  SELECT business hours / schedule / blocks for this slot   -- sanity re-check
  INSERT INTO appointments (...)                              -- protected by
COMMIT                                                          -- the EXCLUDE
                                                                  -- constraint
```
If two customers race for the same slot, the second `INSERT` fails the
`EXCLUDE` constraint and the API returns a friendly
"this time was just booked, please pick another" (§37 of the spec) — never a
raw DB error.

See `apps/api/tests/availability.test.ts` for the unit tests (buffers,
overlapping appointments, vacations, business closed, slot at the exact edge
of working hours, DST-adjacent day, service longer than remaining window).

---

## 6. API contracts **[Phase 1: shapes defined; booking + availability routes implemented]**

Consistent envelope for every endpoint:

```jsonc
// success
{ "data": { ... }, "meta": { "page": 1, "perPage": 20, "total": 134 } }
// error
{ "error": { "code": "SLOT_UNAVAILABLE", "message": "This time slot was just booked. Please choose another.", "fields": {} } }
```

Status codes: `200/201` success, `400` validation, `401` unauthenticated,
`403` unauthorized (permission or tenant mismatch), `404` not found *within
your tenant* (never leaks "exists in another tenant" via a 403 vs 404
distinction), `409` conflict (double-booking, plan limit reached), `422`
semantic validation (e.g. reschedule outside allowed window), `429` rate
limited, `5xx` unexpected.

Route groups (prefix `/api/v1`):

```
/auth            register, login, refresh, logout
/onboarding      wizard steps (draft business → publish)
/businesses/:id  profile, branding, locations
/employees       CRUD, schedules, vacations
/services        CRUD, categories
/customers       CRUD, search
/availability    GET /availability?serviceId&employeeId?&date  (public, rate-limited)
/appointments    POST (book), GET (calendar/list), PATCH (reschedule/status)
/notifications   templates, history
/billing         plan, subscription, invoices
/analytics       KPIs, charts
/admin/*         super-admin only: businesses, subscriptions, feature flags, system health
/public/:slug    the public booking page's read APIs (business profile, services, employees)
```

Pagination: `?page&perPage` (max 100), filtering `?status=&employeeId=&from=&to=`,
sorting `?sort=-createdAt`. All list endpoints are paginated by default —
per §33, nothing loads a full appointment history unbounded.

---

## 7. Booking status state machine **[Phase 1]**

```
PENDING → CONFIRMED → COMPLETED
PENDING → CANCELLED
CONFIRMED → CANCELLED
CONFIRMED → RESCHEDULED → (creates new appointment in PENDING/CONFIRMED, links via rescheduledFromId)
CONFIRMED → NO_SHOW
```
Enforced by a single `canTransition(from, to)` function — no route handler
sets `status` directly; they call `transitionAppointment(id, targetStatus)`
which validates the edge and writes `AppointmentStatusHistory`.

---

## 8. Folder structure **[Phase 1]**

```
apps/api/
  prisma/schema.prisma
  src/
    core/
      availability/        # pure domain module, see §5
      booking/              # state machine, transition rules
      tenancy/              # TenantContext type + guards
    modules/
      auth/
      onboarding/
      businesses/
      employees/
      services/
      customers/
      appointments/
      notifications/        # queue + provider interfaces (email/sms/whatsapp)
      billing/               # plan limits + provider interface (stripe-shaped)
      analytics/
      admin/
    middleware/
      resolveTenant.ts
      authenticate.ts
      authorize.ts
      rateLimit.ts
      auditLog.ts
    lib/
      prisma.ts, redis.ts, logger.ts, jwt.ts
  tests/
docs/
  ARCHITECTURE.md (this file)
```
Each `modules/*` folder is `routes.ts + service.ts + repository.ts + schema.ts`
— routes never talk to Prisma directly, only through that module's
repository, and never contain business logic, only orchestration.

---

## 9. Known scalability edges (flagged now, not discovered later)

- **Availability queries at 100k+ appointments**: bounded by the
  `(employee_id, starts_at)` index and by only ever querying a single day's
  window (never "all future appointments"). Analytics queries that *do* need
  wide ranges run against a read replica once that's provisioned.
- **Hot single-employee contention** (many customers hitting the same
  popular stylist's slot): the DB `EXCLUDE` constraint means we can hand out
  optimistic reads and only serialize at the final `INSERT`, instead of
  locking the whole day.
- **Multi-location businesses**: `Location` sits between `Business` and
  `Employee`/`Service`; nothing assumes a business has exactly one location,
  so this doesn't need a later migration.
- **Vertical expansion (doctors, coaches, etc.)**: `Service` intentionally has
  no medical fields. A future `HealthcareBusiness` vertical would add its own
  compliant tables (e.g. `PatientRecord`) in a separate module rather than
  bolting fields onto `Customer` — per §19/§27 of the spec.
- **i18n**: no user-facing string is written inline in Phase 1 code; route
  validation errors and notification templates are already keyed, even
  though only `en` copy exists yet.

---

## 10. Internationalization — Arabic as the principal language **[Phase 1]**

- `Business.locale` defaults to `"ar"` — every new tenant's public booking
  page, notifications, and default dashboard language are Arabic unless the
  owner changes it in **Settings → Language**.
- `User.locale` (also defaults to `"ar"`) lets an individual dashboard user
  override their own UI language independent of the business default (e.g.
  a French-speaking manager at an Arabic-first salon).
- `src/i18n/locales.ts` defines the locale registry — Arabic is listed
  first, flagged `direction: "rtl"`, and is `DEFAULT_LOCALE`.
- Translation bundles (`src/i18n/locales/{ar,fr,en}.json`) are **authored in
  Arabic first**; French and English mirror the same key structure. The
  lookup helper (`src/i18n/t.ts`) falls back to Arabic — never English —
  when a key or an unrecognized locale is requested, reflecting Arabic's
  status as the source of truth.
- API endpoints resolve the response language as: explicit `?locale=` query
  param (what the booking-page frontend would send for the visitor's chosen
  language) → the business's `locale` (public/booking routes) or the
  authenticated user's `locale` (dashboard routes) → `DEFAULT_LOCALE` ("ar").
- `GET /api/v1/settings/locales` returns the supported-locale list (Arabic
  first) so the frontend never hardcodes the language picker.
- `PATCH /api/v1/businesses/:id/settings/locale` and
  `PATCH /api/v1/users/me/locale` are how the language is actually changed
  in Settings, each gated by the same permission/auth middleware as every
  other tenant write.
- RTL is a rendering concern for the (not-yet-built) frontend: `direction:
  "rtl"` on the Arabic locale entry is what the Next.js `<html dir=...>`
  and Tailwind logical-properties setup should read from when that phase is
  built — no code changes needed in this module to support it.
- Test coverage: `tests/i18n.test.ts` asserts Arabic is `DEFAULT_LOCALE`,
  that it's flagged RTL, that lookups fall back to Arabic (not English) for
  unknown locales, and that all three locale files have identical key
  coverage (no silently-missing translations).

## 11. What's in this repo right now vs. what's next

**Implemented (Phase 1 — Foundation):** Prisma schema (full multi-tenant
model), tenant/auth/RBAC middleware, availability engine + unit tests,
booking transaction with the anti-double-booking constraint, basic
auth (register/login/refresh), and i18n with Arabic as the principal/default
locale (§10) including the Settings endpoints that change it.

**Not yet implemented (Phases 2–6, by design — see spec §40):** the
Next.js dashboard/calendar UI and public booking page, notification
provider implementations, Stripe webhook handlers, admin panel UI,
analytics rollups, E2E tests. The architecture above already accounts
for all of them; building each is now a matter of filling in a module
using the same patterns, not redesigning anything.
