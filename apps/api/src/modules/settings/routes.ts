import { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../../lib/prisma";
import { authenticate } from "../../middleware/authenticate";
import { requireMembership, requirePermission } from "../../middleware/tenant";
import { LOCALES, DEFAULT_LOCALE } from "../../i18n/locales";

const localeBody = z.object({
  locale: z.enum(["ar", "fr", "en"]),
});

export async function settingsRoutes(app: FastifyInstance) {
  // Lets the frontend render the language picker without hardcoding the
  // list — Arabic is returned first since it's the platform's principal
  // language (see i18n/locales.ts).
  app.get("/api/v1/settings/locales", async (_req, reply) => {
    return reply.send({ data: Object.values(LOCALES), meta: { default: DEFAULT_LOCALE } });
  });

  app.get(
    "/api/v1/businesses/:businessId/settings",
    { preHandler: [authenticate, requireMembership, requirePermission("business:manage_ownership")] },
    async (req, reply) => {
      const business = await prisma.business.findUniqueOrThrow({ where: { id: req.tenant!.businessId } });
      return reply.send({
        data: {
          locale: business.locale,
          supportedLocales: business.supportedLocales,
          primaryColor: business.primaryColor,
          timezone: business.timezone,
          defaultCurrency: business.defaultCurrency,
        },
      });
    }
  );

  // Changing the business's principal language. Defaults to Arabic for
  // every new business (see Business.locale in prisma/schema.prisma) —
  // this endpoint is how an owner switches it, e.g. to French or English.
  app.patch(
    "/api/v1/businesses/:businessId/settings/locale",
    { preHandler: [authenticate, requireMembership, requirePermission("business:manage_ownership")] },
    async (req, reply) => {
      const parsed = localeBody.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: { code: "VALIDATION_ERROR", message: "Invalid locale.", fields: parsed.error.flatten() } });
      }
      const updated = await prisma.business.update({
        where: { id: req.tenant!.businessId },
        data: { locale: parsed.data.locale },
      });
      return reply.send({ data: { locale: updated.locale } });
    }
  );

  // A dashboard user's own UI language, independent of the business default
  // (e.g. a French-speaking manager working for an Arabic-first salon).
  app.patch(
    "/api/v1/users/me/locale",
    { preHandler: [authenticate] },
    async (req, reply) => {
      const parsed = localeBody.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: { code: "VALIDATION_ERROR", message: "Invalid locale." } });
      }
      const updated = await prisma.user.update({
        where: { id: req.authUser!.id },
        data: { locale: parsed.data.locale },
      });
      return reply.send({ data: { locale: updated.locale } });
    }
  );
}
