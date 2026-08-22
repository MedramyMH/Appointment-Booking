import { prisma } from "../../lib/prisma";
import { computeAvailableSlots } from "../../core/availability/computeAvailableSlots";
import { AvailableSlot, EmployeeCandidate, Interval } from "../../core/availability/types";
import { zonedTimeToUtc } from "date-fns-tz";

const weekdayOf = (date: Date, tz: string): number => {
  // Weekday computed in the business's local timezone, not server-local.
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short" });
  const map: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return map[fmt.format(date)];
};

function localTimeToUtc(dateStr: string, time: string, tz: string): number {
  // e.g. dateStr "2026-08-24", time "09:00", tz "Africa/Tunis" -> epoch ms in UTC.
  // date-fns-tz handles the DST offset for that specific date, not a fixed offset.
  return zonedTimeToUtc(`${dateStr}T${time}:00`, tz).getTime();
}

export interface GetAvailabilityParams {
  businessId: string;
  serviceId: string;
  employeeId?: string; // optional: customer didn't pick a specific professional
  date: string; // "YYYY-MM-DD", business-local date
}

export async function getAvailableSlots(params: GetAvailabilityParams): Promise<AvailableSlot[]> {
  const business = await prisma.business.findUniqueOrThrow({ where: { id: params.businessId } });
  const service = await prisma.service.findUniqueOrThrow({ where: { id: params.serviceId } });
  const rules = await prisma.bookingRules.findUnique({ where: { businessId: params.businessId } });
  const tz = business.timezone;
  const weekday = weekdayOf(new Date(`${params.date}T12:00:00Z`), tz);

  // 1. Is the business open this day at all? (holiday / temp closure => empty)
  const closures = await prisma.scheduleException.findMany({
    where: {
      businessId: params.businessId,
      employeeId: null,
      type: { in: ["HOLIDAY", "TEMPORARY_CLOSURE"] },
      startDate: { lte: new Date(params.date) },
      endDate: { gte: new Date(params.date) },
    },
  });
  if (closures.length > 0) return [];

  // For Phase 1, business hours are modeled the same way as employee working
  // hours (WorkingSchedule) but keyed by a null employeeId meaning
  // "business-wide default"; a real deployment would likely have an explicit
  // BusinessHours table per location — noted as a Phase 2 refinement.
  const businessHoursRows = await prisma.workingSchedule.findMany({
    where: { employeeId: { in: await employeeIdsFor(params.businessId) }, weekday },
  });
  const businessHours: Interval[] = mergeBusinessHours(businessHoursRows, params.date, tz);

  // 2. Which employees can even perform this service?
  const eligibleEmployees = await prisma.employeeService.findMany({
    where: {
      serviceId: params.serviceId,
      ...(params.employeeId ? { employeeId: params.employeeId } : {}),
      employee: { isActive: true, businessId: params.businessId },
    },
    include: { employee: true },
  });

  const dayStart = localTimeToUtc(params.date, "00:00", tz);
  const dayEnd = localTimeToUtc(params.date, "23:59", tz);

  const candidates: EmployeeCandidate[] = [];
  for (const { employee } of eligibleEmployees) {
    const schedule = await prisma.workingSchedule.findMany({ where: { employeeId: employee.id, weekday } });
    const workingIntervals = schedule.map((s) => ({
      start: localTimeToUtc(params.date, s.startTime, tz),
      end: localTimeToUtc(params.date, s.endTime, tz),
    }));

    const vacations = await prisma.scheduleException.findMany({
      where: {
        employeeId: employee.id,
        type: { in: ["DAY_OFF", "VACATION"] },
        startDate: { lte: new Date(params.date) },
        endDate: { gte: new Date(params.date) },
      },
    });
    const blocked = await prisma.blockedPeriod.findMany({
      where: { employeeId: employee.id, startsAt: { lt: new Date(dayEnd) }, endsAt: { gt: new Date(dayStart) } },
    });
    const blockedPeriods: Interval[] = [
      ...vacations.map(() => ({ start: dayStart, end: dayEnd })), // whole day off
      ...blocked.map((b) => ({ start: b.startsAt.getTime(), end: b.endsAt.getTime() })),
    ];

    const existing = await prisma.appointment.findMany({
      where: {
        employeeId: employee.id,
        status: { notIn: ["CANCELLED", "RESCHEDULED"] },
        startsAt: { lt: new Date(dayEnd) },
        endsAt: { gt: new Date(dayStart) },
      },
    });
    const existingAppointments: Interval[] = existing.map((a) => ({ start: a.startsAt.getTime(), end: a.endsAt.getTime() }));

    candidates.push({ employeeId: employee.id, workingIntervals, existingAppointments, blockedPeriods });
  }

  return computeAvailableSlots({
    dayStart,
    dayEnd,
    businessHours,
    service: {
      durationMinutes: service.durationMinutes,
      bufferBeforeMinutes: service.bufferBeforeMinutes,
      bufferAfterMinutes: service.bufferAfterMinutes,
    },
    slotIntervalMinutes: rules?.slotIntervalMinutes ?? 30,
    employeeCandidates: candidates,
    bookingRules: {
      minAdvanceMinutes: rules?.minAdvanceMinutes ?? 120,
      maxAdvanceDays: rules?.maxAdvanceDays ?? 60,
    },
    now: Date.now(),
  });
}

async function employeeIdsFor(businessId: string): Promise<string[]> {
  const employees = await prisma.employee.findMany({ where: { businessId }, select: { id: true } });
  return employees.map((e) => e.id);
}

function mergeBusinessHours(rows: { startTime: string; endTime: string }[], date: string, tz: string): Interval[] {
  return rows.map((r) => ({ start: localTimeToUtc(date, r.startTime, tz), end: localTimeToUtc(date, r.endTime, tz) }));
}
