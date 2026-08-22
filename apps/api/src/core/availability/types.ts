/**
 * Pure domain types for the availability engine.
 * No Prisma, no Fastify, no I/O — see docs/ARCHITECTURE.md §5.
 * All instants are epoch milliseconds (UTC). Localization to a business's
 * wall-clock hours happens at the boundary (repository layer), using the
 * IANA timezone, BEFORE these functions are called — so DST is handled by
 * the timezone conversion, never inside this module.
 */

export interface Interval {
  start: number; // epoch ms
  end: number; // epoch ms
}

export interface ServiceRequirement {
  durationMinutes: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
}

export interface EmployeeCandidate {
  employeeId: string;
  /** That day's working intervals, already intersected with any exceptions. */
  workingIntervals: Interval[];
  /** Busy ranges from existing (non-cancelled) appointments, buffers already applied. */
  existingAppointments: Interval[];
  /** Vacations / days off / ad-hoc blocks for that day. */
  blockedPeriods: Interval[];
}

export interface BookingRules {
  minAdvanceMinutes: number;
  maxAdvanceDays: number;
}

export interface AvailabilityQuery {
  /** Start-of-day and end-of-day for the queried date, in UTC epoch ms
   *  (already computed by the caller from the business's local date + tz). */
  dayStart: number;
  dayEnd: number;
  businessHours: Interval[];
  service: ServiceRequirement;
  slotIntervalMinutes: number;
  employeeCandidates: EmployeeCandidate[];
  bookingRules: BookingRules;
  now: number; // epoch ms, injected for testability
}

export interface AvailableSlot {
  start: number;
  end: number;
  employeeIds: string[];
}
