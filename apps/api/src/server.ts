import Fastify from "fastify";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import { randomUUID } from "crypto";
import { authRoutes } from "./modules/auth/routes";
import { appointmentRoutes } from "./modules/appointments/routes";
import { settingsRoutes } from "./modules/settings/routes";
import { prisma } from "./lib/prisma";
import { t } from "./i18n/t";
import { DEFAULT_LOCALE } from "./i18n/locales";

export function buildServer() {
  const app = Fastify({
    logger: {
      level: process.env.LOG_LEVEL ?? "info",
      // Structured logs w/ a request id on every line — see docs/ARCHITECTURE.md §"Observability".
    },
    genReqId: () => randomUUID(),
  });

  app.register(cors, { origin: (process.env.CORS_ORIGINS ?? "").split(",").filter(Boolean) });

  // Public endpoints (availability, booking, public business profile) are
  // the ones an attacker/bot would hammer — tighter limit than the default.
  app.register(rateLimit, {
    max: 100,
    timeWindow: "1 minute",
    keyGenerator: (req) => (req.headers["x-forwarded-for"] as string) ?? req.ip,
  });

  app.get("/health", async () => ({ status: "ok" }));
  app.get("/health/db", async (_req, reply) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      return { status: "ok" };
    } catch {
      return reply.code(503).send({ status: "unavailable" });
    }
  });

  app.setErrorHandler((err, req, reply) => {
    req.log.error(err);
    // Never leak raw backend errors to the client (spec §37). Falls back to
    // the platform's principal language (Arabic) when no locale is known.
    if (reply.statusCode < 400) reply.code(500);
    return reply.send({ error: { code: "INTERNAL_ERROR", message: t("errors.INTERNAL_ERROR", DEFAULT_LOCALE) } });
  });

  app.register(authRoutes);
  app.register(appointmentRoutes);
  app.register(settingsRoutes);

  return app;
}

if (require.main === module) {
  const app = buildServer();
  const port = Number(process.env.PORT ?? 4000);
  app.listen({ port, host: "0.0.0.0" }).then(() => {
    app.log.info(`API listening on :${port}`);
  });
}
