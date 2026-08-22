import { FastifyRequest, FastifyReply } from "fastify";
import { verifyAccessToken } from "../lib/jwt";
import { prisma } from "../lib/prisma";

declare module "fastify" {
  interface FastifyRequest {
    authUser?: { id: string; isSuperAdmin: boolean };
  }
}

/** Step 1 of the chain in docs/ARCHITECTURE.md §4: verify the JWT and attach the user. */
export async function authenticate(req: FastifyRequest, reply: FastifyReply) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    return reply.code(401).send({ error: { code: "UNAUTHENTICATED", message: "Missing or invalid Authorization header." } });
  }

  try {
    const payload = verifyAccessToken(header.slice("Bearer ".length));
    const user = await prisma.user.findUnique({ where: { id: payload.userId } });
    if (!user || !user.isActive) {
      return reply.code(401).send({ error: { code: "UNAUTHENTICATED", message: "Account is inactive or no longer exists." } });
    }
    req.authUser = { id: user.id, isSuperAdmin: user.isSuperAdmin };
  } catch {
    return reply.code(401).send({ error: { code: "UNAUTHENTICATED", message: "Invalid or expired token." } });
  }
}
