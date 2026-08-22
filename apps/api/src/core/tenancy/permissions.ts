export type Permission =
  | "appointments:read"
  | "appointments:write"
  | "employees:read"
  | "employees:write"
  | "services:read"
  | "services:write"
  | "customers:read"
  | "customers:write"
  | "analytics:read"
  | "billing:manage"
  | "business:manage_ownership";

export type Role = "SUPER_ADMIN" | "OWNER" | "MANAGER" | "EMPLOYEE";

// Data, not code — changing what a Manager can do is a config change.
// See docs/ARCHITECTURE.md §4.
export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  SUPER_ADMIN: [
    "appointments:read", "appointments:write",
    "employees:read", "employees:write",
    "services:read", "services:write",
    "customers:read", "customers:write",
    "analytics:read", "billing:manage", "business:manage_ownership",
  ],
  OWNER: [
    "appointments:read", "appointments:write",
    "employees:read", "employees:write",
    "services:read", "services:write",
    "customers:read", "customers:write",
    "analytics:read", "billing:manage", "business:manage_ownership",
  ],
  MANAGER: [
    // Per spec §4: manager can manage appointments/employees/customers/services
    // but NOT billing or ownership unless explicitly granted.
    "appointments:read", "appointments:write",
    "employees:read", "employees:write",
    "services:read", "services:write",
    "customers:read", "customers:write",
    "analytics:read",
  ],
  EMPLOYEE: [
    "appointments:read", "appointments:write", // own appointments only — enforced at repository level via employeeId
    "customers:read",
  ],
};

export function roleHasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}
