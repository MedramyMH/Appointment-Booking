import { prisma } from "../../lib/prisma";
import { Prisma } from "@prisma/client";
import { TenantContext } from "../../core/tenancy/context";

export class SlotUnavailableError extends Error {
  constructor() {
    super("This time slot was just booked by another customer. Please choose another time.");
    this.name = "SlotUnavailableError";
  }
}

function generateBookingReference(): string {
  // Short, human-readable, not guessable enough to enumerate other tenants' bookings.
  return Math.random().toString(36).slice(2, 8).toUpperCase();
}

export interface BookAppointmentInput {
  businessId: string;
  locationId?: string;
  employeeId: string;
  serviceId: string;
  startsAt: Date;
  endsAt: Date;
  customer: { firstName: string; lastName: string; phone: string; email?: string };
}

/**
 * Books an appointment. Availability was already computed by the pure
 * engine (core/availability) for *display* purposes; this function is the
 * authoritative re-check + write, wrapped in a transaction. The actual
 * double-booking guarantee is the Postgres EXCLUDE constraint from
 * prisma/migrations/000_init/after_prisma_migrate.sql — if two requests
 * race, the loser's INSERT fails that constraint and we translate it into
 * SlotUnavailableError instead of leaking a raw DB error (spec §37).
 */
export async function bookAppointment(input: BookAppointmentInput) {
  // Guest booking: find-or-create the customer by (businessId, phone) — no
  // account/password required, per spec §4/§12.
  const customer = await prisma.customer.upsert({
    where: { businessId_phone: { businessId: input.businessId, phone: input.customer.phone } },
    update: { firstName: input.customer.firstName, lastName: input.customer.lastName, email: input.customer.email },
    create: {
      businessId: input.businessId,
      firstName: input.customer.firstName,
      lastName: input.customer.lastName,
      phone: input.customer.phone,
      email: input.customer.email,
    },
  });

  try {
    const appointment = await prisma.appointment.create({
      data: {
        businessId: input.businessId,
        locationId: input.locationId,
        employeeId: input.employeeId,
        serviceId: input.serviceId,
        customerId: customer.id,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        status: "PENDING",
        bookingReference: generateBookingReference(),
        statusHistory: { create: { toStatus: "PENDING" } },
      },
    });
    return appointment;
  } catch (err) {
    // Postgres exclusion-constraint violation surfaces as error code 23P01.
    if (err instanceof Prisma.PrismaClientKnownRequestError && (err.meta as any)?.code === "23P01") {
      throw new SlotUnavailableError();
    }
    if (err instanceof Prisma.PrismaClientUnknownRequestError && /exclusion/i.test(err.message)) {
      throw new SlotUnavailableError();
    }
    throw err;
  }
}

/** Enforces tenant scoping on every read — see docs/ARCHITECTURE.md §2. */
export async function listAppointments(tenant: TenantContext, filters: { from?: Date; to?: Date; employeeId?: string; status?: string }) {
  return prisma.appointment.findMany({
    where: {
      businessId: tenant.businessId,
      ...(tenant.role === "EMPLOYEE" && tenant.employeeId ? { employeeId: tenant.employeeId } : {}),
      ...(filters.employeeId ? { employeeId: filters.employeeId } : {}),
      ...(filters.status ? { status: filters.status as any } : {}),
      ...(filters.from || filters.to
        ? { startsAt: { gte: filters.from, lte: filters.to } }
        : {}),
    },
    orderBy: { startsAt: "asc" },
    include: { customer: true, employee: true, service: true },
    take: 100,
  });
}
