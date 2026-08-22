/**
 * Every tenant-scoped repository call requires a TenantContext. There is no
 * code path that queries Appointment/Customer/Employee/etc. without a
 * business_id filter — see docs/ARCHITECTURE.md §2.
 */
export interface TenantContext {
  businessId: string;
  userId: string;
  role: "SUPER_ADMIN" | "OWNER" | "MANAGER" | "EMPLOYEE";
  /** Set only when role === EMPLOYEE, to scope "my appointments" views. */
  employeeId?: string;
}

export function requireTenant(ctx: TenantContext | undefined): TenantContext {
  if (!ctx) {
    throw new Error("Attempted a tenant-scoped operation without a TenantContext");
  }
  return ctx;
}
