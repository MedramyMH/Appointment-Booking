-- Run this AFTER `prisma migrate dev`/`deploy` creates the base tables.
-- Prisma can't express a Postgres EXCLUDE constraint natively, so it lives
-- here as a follow-up migration. This is the actual, database-enforced
-- guarantee that two overlapping appointments can never both be inserted
-- for the same employee, even under concurrent requests. See
-- docs/ARCHITECTURE.md §3 and §5 ("Concurrency / race safety").

CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE "Appointment"
  ADD CONSTRAINT no_overlapping_appointments
  EXCLUDE USING gist (
    "employeeId" WITH =,
    tstzrange("startsAt", "endsAt") WITH &&
  )
  WHERE ("status" NOT IN ('CANCELLED', 'RESCHEDULED'));

-- Composite indexes backing the availability query and the calendar view.
CREATE INDEX IF NOT EXISTS idx_appointment_business_startsat
  ON "Appointment" ("businessId", "startsAt");

CREATE INDEX IF NOT EXISTS idx_appointment_employee_startsat
  ON "Appointment" ("employeeId", "startsAt");
