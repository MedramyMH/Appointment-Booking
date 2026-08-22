import { Interval } from "./types";

const MIN_MS = 60_000;

export function minutes(ms: number): number {
  return ms / MIN_MS;
}

export function toMs(min: number): number {
  return min * MIN_MS;
}

/** True if two intervals overlap (touching edges do NOT count as overlap). */
export function overlaps(a: Interval, b: Interval): boolean {
  return a.start < b.end && b.start < a.end;
}

/** True if `inner` is fully contained within `outer`. */
export function contains(outer: Interval, inner: Interval): boolean {
  return outer.start <= inner.start && inner.end <= outer.end;
}

/**
 * Intersect a list of "allowed" intervals with a list of "blocked" intervals,
 * returning the free remainder. Used to turn
 * (business hours ∩ employee hours) minus (vacations/blocks) into free time.
 */
export function subtractIntervals(free: Interval[], blocked: Interval[]): Interval[] {
  let result = [...free].sort((a, b) => a.start - b.start);

  for (const block of blocked) {
    const next: Interval[] = [];
    for (const interval of result) {
      if (!overlaps(interval, block)) {
        next.push(interval);
        continue;
      }
      // Split interval around the blocked chunk.
      if (interval.start < block.start) {
        next.push({ start: interval.start, end: Math.min(interval.end, block.start) });
      }
      if (interval.end > block.end) {
        next.push({ start: Math.max(interval.start, block.end), end: interval.end });
      }
    }
    result = next.filter((i) => i.end > i.start);
  }

  return result;
}

/** Intersection of two interval lists (e.g. business hours ∩ employee hours). */
export function intersectIntervals(a: Interval[], b: Interval[]): Interval[] {
  const result: Interval[] = [];
  for (const ai of a) {
    for (const bi of b) {
      const start = Math.max(ai.start, bi.start);
      const end = Math.min(ai.end, bi.end);
      if (start < end) result.push({ start, end });
    }
  }
  return result;
}
