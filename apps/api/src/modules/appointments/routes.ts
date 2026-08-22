import { FastifyInstance } from "fastify";
import { z } from "zod";
import { getAvailableSlots } from "../availability/availabilityRepository";
import { bookAppointment, listAppointments, SlotUnavailableError } from "./bookingService";
import { authenticate } from "../../middleware/authenticate";
import { requireMembership, requirePermission } from "../../middleware/tenant";
import { assertTransition, InvalidStatusTransitionError } from "../../core/booking/statusMachine";
import { prisma } from "../../lib/prisma";
import { t } from "../../i18n/t";
import { DEFAULT_LOCALE } from "../../i18n/locales";

const availabilityQuery = z.object({
  businessId: z.string().uuid(),
  serviceId: z.string().uuid(),
  employeeId: z.string().uuid().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

const bookingBody = z.object({
  businessId: z.string().uuid(),
  employeeId: z.string().uuid(),
  serviceId: z.string().uuid(),
  locationId: z.string().uuid().optional(),
  startsAt: z.string().datetime(),
  customer: z.object({
    firstName: z.string().min(1),
    lastName: z.string().min(1),
    phone: z.string().min(6),
    email: z.string().email().optional(),
  }),
});

export async function appointmentRoutes(app: FastifyInstance) {
  // ---- PUBLIC: no auth required, used by the booking page. Rate-limited
  // in production config (see server.ts) since this is unauthenticated. ----

  app.get("/api/v1/availability", async (req, reply) => {
    const parsed = availabilityQuery.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: { code: "VALIDATION_ERROR", message: t("errors.VALIDATION_ERROR", DEFAULT_LOCALE), fields: parsed.error.flatten() } });
    }
    const slots = await getAvailableSlots(parsed.data);
    return reply.send({ data: slots });
  });

  app.post("/api/v1/appointments/book", async (req, reply) => {
    const parsed = bookingBody.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: { code: "VALIDATION_ERROR", message: t("errors.VALIDATION_ERROR", DEFAULT_LOCALE), fields: parsed.error.flatten() } });
    }
    const { businessId, employeeId, serviceId, locationId, startsAt, customer } = parsed.data;

    // Resolve the response language: an explicit ?locale= query param wins
    // (the booking-page frontend passes the visitor's chosen language),
    // otherwise fall back to the business's own default locale — which is
    // Arabic unless the business owner changed it in Settings.
    const business = await prisma.business.findUnique({ where: { id: businessId } });
    const requestedLocale = (req.query as { locale?: string })?.locale;
    const locale = requestedLocale ?? business?.locale ?? DEFAULT_LOCALE;

    const service = await prisma.service.findFirst({ where: { id: serviceId, businessId } });
    if (!service || !service.onlineBookingEnabled) {
      return reply.code(404).send({ error: { code: "NOT_FOUND", message: t("errors.NOT_FOUND", locale) } });
    }
    const start = new Date(startsAt);
    const end = new Date(start.getTime() + service.durationMinutes * 60_000);

    try {
      const appointment = await bookAppointment({
        businessId, employeeId, serviceId, locationId, startsAt: start, endsAt: end, customer,
      });
      return reply.code(201).send({ data: appointment });
    } catch (err) {
      if (err instanceof SlotUnavailableError) {
        return reply.code(409).send({ error: { code: "SLOT_UNAVAILABLE", message: t("errors.SLOT_UNAVAILABLE", locale) } });
      }
      req.log.error(err);
      return reply.code(500).send({ error: { code: "INTERNAL_ERROR", message: t("errors.INTERNAL_ERROR", locale) } });
    }
  });

  // ---- AUTHENTICATED: dashboard calendar/list, status transitions ----

  app.get(
    "/api/v1/appointments",
    { preHandler: [authenticate, requireMembership, requirePermission("appointments:read")] },
    async (req, reply) => {
      const q = req.query as { from?: string; to?: string; employeeId?: string; status?: string };
      const appointments = await listAppointments(req.tenant!, {
        from: q.from ? new Date(q.from) : undefined,
        to: q.to ? new Date(q.to) : undefined,
        employeeId: q.employeeId,
        status: q.status,
      });
      return reply.send({ data: appointments, meta: { page: 1, perPage: 100, total: appointments.length } });
    }
  );

  app.patch(
    "/api/v1/appointments/:id/status",
    { preHandler: [authenticate, requireMembership, requirePermission("appointments:write")] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const { status: targetStatus } = req.body as { status: string };

      const dashboardUser = await prisma.user.findUnique({ where: { id: req.tenant!.userId } });
      const locale = dashboardUser?.locale ?? DEFAULT_LOCALE;

      const appointment = await prisma.appointment.findFirst({ where: { id, businessId: req.tenant!.businessId } });
      if (!appointment) {
        return reply.code(404).send({ error: { code: "NOT_FOUND", message: t("errors.NOT_FOUND", locale) } });
      }

      try {
        assertTransition(appointment.status as any, targetStatus as any);
      } catch (err) {
        if (err instanceof InvalidStatusTransitionError) {
          return reply.code(422).send({ error: { code: "INVALID_TRANSITION", message: err.message } });
        }
        throw err;
      }

      const updated = await prisma.$transaction(async (tx) => {
        const a = await tx.appointment.update({ where: { id }, data: { status: targetStatus as any } });
        await tx.appointmentStatusHistory.create({
          data: { appointmentId: id, fromStatus: appointment.status, toStatus: targetStatus as any, changedByUserId: req.tenant!.userId },
        });
        return a;
      });

      return reply.send({ data: updated });
    }
  );
}
