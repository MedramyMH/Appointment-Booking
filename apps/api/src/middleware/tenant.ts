import { FastifyRequest, FastifyReply } from "fastify";
import { prisma } from "../lib/prisma";
import { Permission, roleHasPermission } from "../core/tenancy/permissions";
import { TenantContext } from "../core/tenancy/context";

declare module "fastify" {
  interface FastifyRequest {
    tenant?: TenantContext;
  }
}

/**
 * Step 2: resolve the business (from :businessId param or X-Business-Id
 * header — the public booking routes resolve it from the URL slug instead
 * and never reach this middleware, see modules/availability & /public/*).
 * Step 3: require the authenticated user to actually be a member.
 * Combined here to keep the "am I even in this tenant" check in one place.
 */
export async function requireMembership(req: FastifyRequest, reply: FastifyReply) {
  if (!req.authUser) {
    return reply.code(401).send({ error: { code: "UNAUTHENTICATED", message: "Not authenticated." } });
  }

  const businessId =
    (req.params as any)?.businessId ?? (req.headers["x-business-id"] as string | undefined);

  if (!businessId) {
    return reply.code(400).send({ error: { code: "MISSING_BUSINESS", message: "No business context provided." } });
  }

  if (req.authUser.isSuperAdmin) {
    // Super admins act platform-wide but still go through /admin/* routes
    // for anything destructive — this just lets read-through work if needed.
    req.tenant = { businessId, userId: req.authUser.id, role: "OWNER" };
    return;
  }

  const membership = await prisma.businessMember.findUnique({
    where: { userId_businessId: { userId: req.authUser.id, businessId } },
  });

  if (!membership) {
    // 404, not 403: never confirm to a caller that a business id exists
    // when they're not a member of it (§6 "never leaks exists-in-another-tenant").
    return reply.code(404).send({ error: { code: "NOT_FOUND", message: "Not found." } });
  }

  req.tenant = {
    businessId,
    userId: req.authUser.id,
    role: membership.role,
    employeeId: membership.employeeId ?? undefined,
  };
}

/** Step 4: permission check, data-driven from ROLE_PERMISSIONS. */
export function requirePermission(permission: Permission) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.tenant || !roleHasPermission(req.tenant.role, permission)) {
      return reply.code(403).send({ error: { code: "FORBIDDEN", message: "You don't have permission to do this." } });
    }
  };
}
