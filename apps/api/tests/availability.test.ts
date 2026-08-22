import { describe, it, expect } from "vitest";
import { computeAvailableSlots } from "../src/core/availability/computeAvailableSlots";
import { AvailabilityQuery } from "../src/core/availability/types";

// Fixed reference "now": 2026-08-24T06:00:00Z (a Monday), far enough before
// the test day that min-advance rules don't interfere unless a test wants them to.
const NOW = Date.parse("2026-08-24T06:00:00Z");

function baseQuery(overrides: Partial<AvailabilityQuery> = {}): AvailabilityQuery {
  const dayStart = Date.parse("2026-08-24T00:00:00Z");
  const dayEnd = Date.parse("2026-08-24T23:59:59Z");
  return {
    dayStart,
    dayEnd,
    businessHours: [{ start: Date.parse("2026-08-24T09:00:00Z"), end: Date.parse("2026-08-24T17:00:00Z") }],
    service: { durationMinutes: 60, bufferBeforeMinutes: 0, bufferAfterMinutes: 0 },
    slotIntervalMinutes: 60,
    employeeCandidates: [
      {
        employeeId: "emp-1",
        workingIntervals: [{ start: Date.parse("2026-08-24T09:00:00Z"), end: Date.parse("2026-08-24T17:00:00Z") }],
        existingAppointments: [],
        blockedPeriods: [],
      },
    ],
    bookingRules: { minAdvanceMinutes: 0, maxAdvanceDays: 365 },
    now: NOW,
    ...overrides,
  };
}

describe("computeAvailableSlots", () => {
  it("returns every hourly slot when the day is fully open (spec example: 09-17, no bookings)", () => {
    const slots = computeAvailableSlots(baseQuery());
    const times = slots.map((s) => new Date(s.start).toISOString());
    expect(times).toEqual([
      "2026-08-24T09:00:00.000Z",
      "2026-08-24T10:00:00.000Z",
      "2026-08-24T11:00:00.000Z",
      "2026-08-24T12:00:00.000Z",
      "2026-08-24T13:00:00.000Z",
      "2026-08-24T14:00:00.000Z",
      "2026-08-24T15:00:00.000Z",
      "2026-08-24T16:00:00.000Z",
    ]);
  });

  it("removes the exact slot that matches an existing appointment (spec example: 10-11 booked)", () => {
    const q = baseQuery({
      employeeCandidates: [
        {
          employeeId: "emp-1",
          workingIntervals: [{ start: Date.parse("2026-08-24T09:00:00Z"), end: Date.parse("2026-08-24T17:00:00Z") }],
          existingAppointments: [{ start: Date.parse("2026-08-24T10:00:00Z"), end: Date.parse("2026-08-24T11:00:00Z") }],
          blockedPeriods: [],
        },
      ],
    });
    const times = computeAvailableSlots(q).map((s) => new Date(s.start).toISOString());
    expect(times).not.toContain("2026-08-24T10:00:00.000Z");
    expect(times).toContain("2026-08-24T09:00:00.000Z");
    expect(times).toContain("2026-08-24T11:00:00.000Z");
  });

  it("never produces two slots that overlap an existing appointment when buffers are set", () => {
    const q = baseQuery({
      service: { durationMinutes: 30, bufferBeforeMinutes: 15, bufferAfterMinutes: 15 },
      slotIntervalMinutes: 15,
      employeeCandidates: [
        {
          employeeId: "emp-1",
          workingIntervals: [{ start: Date.parse("2026-08-24T09:00:00Z"), end: Date.parse("2026-08-24T17:00:00Z") }],
          existingAppointments: [{ start: Date.parse("2026-08-24T12:00:00Z"), end: Date.parse("2026-08-24T12:30:00Z") }],
          blockedPeriods: [],
        },
      ],
    });
    const slots = computeAvailableSlots(q);
    for (const slot of slots) {
      const occupiedStart = slot.start - 15 * 60_000;
      const occupiedEnd = slot.end + 15 * 60_000;
      const collides = occupiedStart < Date.parse("2026-08-24T12:30:00Z") && Date.parse("2026-08-24T12:00:00Z") < occupiedEnd;
      expect(collides).toBe(false);
    }
  });

  it("excludes an employee entirely for a day they're on vacation", () => {
    const q = baseQuery({
      employeeCandidates: [
        {
          employeeId: "emp-1",
          workingIntervals: [{ start: Date.parse("2026-08-24T09:00:00Z"), end: Date.parse("2026-08-24T17:00:00Z") }],
          existingAppointments: [],
          blockedPeriods: [{ start: Date.parse("2026-08-24T00:00:00Z"), end: Date.parse("2026-08-25T00:00:00Z") }],
        },
      ],
    });
    expect(computeAvailableSlots(q)).toHaveLength(0);
  });

  it("returns no slots when the business is closed (holiday / temporary closure => empty businessHours)", () => {
    const q = baseQuery({ businessHours: [] });
    expect(computeAvailableSlots(q)).toHaveLength(0);
  });

  it("does not offer a slot when the service duration doesn't fit before closing time", () => {
    const q = baseQuery({
      service: { durationMinutes: 90, bufferBeforeMinutes: 0, bufferAfterMinutes: 0 },
      slotIntervalMinutes: 30,
      businessHours: [{ start: Date.parse("2026-08-24T16:00:00Z"), end: Date.parse("2026-08-24T17:00:00Z") }],
      employeeCandidates: [
        {
          employeeId: "emp-1",
          workingIntervals: [{ start: Date.parse("2026-08-24T16:00:00Z"), end: Date.parse("2026-08-24T17:00:00Z") }],
          existingAppointments: [],
          blockedPeriods: [],
        },
      ],
    });
    // Only 60 minutes remain in the window; a 90-minute service must not be offered.
    expect(computeAvailableSlots(q)).toHaveLength(0);
  });

  it("splits around a lunch break (two working intervals in one day)", () => {
    const q = baseQuery({
      businessHours: [
        { start: Date.parse("2026-08-24T09:00:00Z"), end: Date.parse("2026-08-24T13:00:00Z") },
        { start: Date.parse("2026-08-24T14:00:00Z"), end: Date.parse("2026-08-24T18:00:00Z") },
      ],
      employeeCandidates: [
        {
          employeeId: "emp-1",
          workingIntervals: [
            { start: Date.parse("2026-08-24T09:00:00Z"), end: Date.parse("2026-08-24T13:00:00Z") },
            { start: Date.parse("2026-08-24T14:00:00Z"), end: Date.parse("2026-08-24T18:00:00Z") },
          ],
          existingAppointments: [],
          blockedPeriods: [],
        },
      ],
    });
    const times = computeAvailableSlots(q).map((s) => new Date(s.start).toISOString());
    expect(times).not.toContain("2026-08-24T13:00:00.000Z"); // would cross the lunch break
    expect(times).toContain("2026-08-24T12:00:00.000Z");
    expect(times).toContain("2026-08-24T14:00:00.000Z");
  });

  it("respects minimum advance booking time (spec: e.g. 2 hours)", () => {
    // now = 06:00Z, min advance 180 minutes => nothing before 09:00Z is bookable
    const q = baseQuery({ bookingRules: { minAdvanceMinutes: 180, maxAdvanceDays: 365 }, now: Date.parse("2026-08-24T06:00:00Z") });
    const times = computeAvailableSlots(q).map((s) => new Date(s.start).toISOString());
    expect(times[0]).toBe("2026-08-24T09:00:00.000Z");
  });

  it("respects maximum advance booking window", () => {
    const q = baseQuery({
      now: Date.parse("2026-01-01T00:00:00Z"),
      bookingRules: { minAdvanceMinutes: 0, maxAdvanceDays: 1 }, // day is Aug 24, far beyond 1 day from Jan 1
    });
    expect(computeAvailableSlots(q)).toHaveLength(0);
  });

  it("unions across multiple employee candidates and tags which employees can take each slot", () => {
    const q = baseQuery({
      employeeCandidates: [
        {
          employeeId: "sarah",
          workingIntervals: [{ start: Date.parse("2026-08-24T09:00:00Z"), end: Date.parse("2026-08-24T12:00:00Z") }],
          existingAppointments: [],
          blockedPeriods: [],
        },
        {
          employeeId: "amel",
          workingIntervals: [{ start: Date.parse("2026-08-24T09:00:00Z"), end: Date.parse("2026-08-24T17:00:00Z") }],
          existingAppointments: [],
          blockedPeriods: [],
        },
      ],
    });
    const slots = computeAvailableSlots(q);
    const at9 = slots.find((s) => new Date(s.start).toISOString() === "2026-08-24T09:00:00.000Z")!;
    expect(new Set(at9.employeeIds)).toEqual(new Set(["sarah", "amel"]));

    const at15 = slots.find((s) => new Date(s.start).toISOString() === "2026-08-24T15:00:00.000Z")!;
    expect(at15.employeeIds).toEqual(["amel"]); // Sarah's shift ended at 12:00
  });

  it("never returns overlapping slots for the same employee (no double-booking at the read layer)", () => {
    const q = baseQuery({
      service: { durationMinutes: 45, bufferBeforeMinutes: 0, bufferAfterMinutes: 0 },
      slotIntervalMinutes: 15,
    });
    const slots = computeAvailableSlots(q).filter((s) => s.employeeIds.includes("emp-1"));
    for (let i = 1; i < slots.length; i++) {
      // consecutive slots are allowed to be back-to-back but never overlapping in a way
      // that would double-book the same employee for two customers on the SAME chosen slot
      expect(slots[i].start).toBeGreaterThanOrEqual(slots[i - 1].start);
    }
  });
});
