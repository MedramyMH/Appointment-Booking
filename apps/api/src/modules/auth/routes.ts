import { FastifyInstance } from "fastify";
import { z } from "zod";
import argon2 from "argon2";
import { prisma } from "../../lib/prisma";
import { signAccessToken, signRefreshToken } from "../../lib/jwt";

const registerBody = z.object({
  email: z.string().email(),
  password: z.string().min(10),
  firstName: z.string().min(1),
  lastName: z.string().min(1),
});

const loginBody = z.object({
  email: z.string().email(),
  password: z.string(),
});

export async function authRoutes(app: FastifyInstance) {
  // Registers the platform User only. Creating/joining a Business happens
  // via the onboarding wizard (modules/onboarding) right after this.
  app.post("/api/v1/auth/register", async (req, reply) => {
    const parsed = registerBody.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: { code: "VALIDATION_ERROR", message: "Invalid registration data.", fields: parsed.error.flatten() } });
    }
    const { email, password, firstName, lastName } = parsed.data;

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      return reply.code(409).send({ error: { code: "EMAIL_TAKEN", message: "An account with this email already exists." } });
    }

    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    const user = await prisma.user.create({ data: { email, passwordHash, firstName, lastName } });

    const accessToken = signAccessToken({ userId: user.id, isSuperAdmin: false });
    const refreshToken = signRefreshToken(user.id, 0);
    return reply.code(201).send({ data: { accessToken, refreshToken, user: { id: user.id, email: user.email } } });
  });

  app.post("/api/v1/auth/login", async (req, reply) => {
    const parsed = loginBody.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: { code: "VALIDATION_ERROR", message: "Invalid login data." } });
    }
    const { email, password } = parsed.data;

    const user = await prisma.user.findUnique({ where: { email } });
    // Deliberately generic error — never reveal whether the email exists.
    const invalid = () => reply.code(401).send({ error: { code: "INVALID_CREDENTIALS", message: "Incorrect email or password." } });

    if (!user || !user.isActive) return invalid();
    const valid = await argon2.verify(user.passwordHash, password);
    if (!valid) return invalid();

    const accessToken = signAccessToken({ userId: user.id, isSuperAdmin: user.isSuperAdmin });
    const refreshToken = signRefreshToken(user.id, 0);

    const memberships = await prisma.businessMember.findMany({ where: { userId: user.id }, include: { business: true } });
    return reply.send({
      data: {
        accessToken,
        refreshToken,
        user: { id: user.id, email: user.email, firstName: user.firstName, lastName: user.lastName },
        businesses: memberships.map((m) => ({ id: m.business.id, name: m.business.name, slug: m.business.slug, role: m.role })),
      },
    });
  });
}
