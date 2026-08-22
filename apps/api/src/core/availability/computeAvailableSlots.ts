import { AvailabilityQuery, AvailableSlot, Interval } from "./types";
import { intersectIntervals, subtractIntervals, overlaps, toMs } from "./intervals";

/**
 * Computes bookable slots for one day. Pure function — see docs/ARCHITECTURE.md §5
 * for the full algorithm description and the edge cases it's designed against.
 */
export function computeAvailableSlots(query: AvailabilityQuery): AvailableSlot[] {
  const {
    businessHours,
    service,
    slotIntervalMinutes,
    employeeCandidates,
    bookingRules,
    now,
  } = query;

  const earliestBookable = now + toMs(bookingRules.minAdvanceMinutes);
  const latestBookable = now + bookingRules.maxAdvanceDays * 24 * 60 * toMs(1);
  const occupiedSpan = toMs(service.bufferBeforeMinutes + service.durationMinutes + service.bufferAfterMinutes);
  const step = toMs(slotIntervalMinutes);

  // slotStart -> set of employeeIds who can take it
  const slotToEmployees = new Map<number, Set<string>>();

  for (const candidate of employeeCandidates) {
    const freeIntervals = subtractIntervals(
      intersectIntervals(businessHours, candidate.workingIntervals),
      [...candidate.existingAppointments, ...candidate.blockedPeriods]
    );

    for (const free of freeIntervals) {
      // Walk candidate start times within this free interval.
      // A slot's *occupied* window is [start - bufferBefore, start + duration + bufferAfter],
      // so the actual bookable start must leave room for bufferBefore inside `free`
      // as well (the buffer itself must not collide with anything either — since
      // `free` already excludes busy time, requiring the whole occupiedSpan to fit
      // inside `free` from `start - bufferBefore` is correct and sufficient).
      const bufferBeforeMs = toMs(service.bufferBeforeMinutes);
      let cursor = free.start + bufferBeforeMs; // first candidate "service start"
      // Align cursor to the slot grid relative to day start would be nicer,
      // but aligning to businessHours start keeps published times "clean"
      // (e.g. 09:00, 09:30 rather than arbitrary offsets).
      while (cursor + service.durationMinutes * 60_000 + toMs(service.bufferAfterMinutes) <= free.end) {
        const occupied: Interval = {
          start: cursor - bufferBeforeMs,
          end: cursor + toMs(service.durationMinutes) + toMs(service.bufferAfterMinutes),
        };

        const withinFree = occupied.start >= free.start && occupied.end <= free.end;
        const inBookingWindow = cursor >= earliestBookable && cursor <= latestBookable;

        if (withinFree && inBookingWindow) {
          const key = cursor;
          if (!slotToEmployees.has(key)) slotToEmployees.set(key, new Set());
          slotToEmployees.get(key)!.add(candidate.employeeId);
        }

        cursor += step;
      }
    }
  }

  return Array.from(slotToEmployees.entries())
    .map(([start, employeeIds]) => ({
      start,
      end: start + toMs(service.durationMinutes),
      employeeIds: Array.from(employeeIds),
    }))
    .sort((a, b) => a.start - b.start);
}
