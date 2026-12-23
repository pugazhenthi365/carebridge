/**
 * Organization-scoped roles. A user has one role per organization membership,
 * so the same person can be an ADMIN in one org and a CUSTOMER in another.
 * The string values match the Prisma `Role` enum exactly.
 */
export const ROLES = ['ADMIN', 'MANAGER', 'TEAM_LEAD', 'AGENT', 'CUSTOMER'] as const;
export type Role = (typeof ROLES)[number];

export const STAFF_ROLES: readonly Role[] = ['ADMIN', 'MANAGER', 'TEAM_LEAD', 'AGENT'];

export const ROLE_LABELS: Record<Role, string> = {
  ADMIN: 'Admin',
  MANAGER: 'Manager',
  TEAM_LEAD: 'Team Lead',
  AGENT: 'Support Agent',
  CUSTOMER: 'Customer',
};

/** Higher number = more privilege. CUSTOMER is outside the staff hierarchy. */
export const ROLE_RANK: Record<Role, number> = {
  CUSTOMER: 0,
  AGENT: 1,
  TEAM_LEAD: 2,
  MANAGER: 3,
  ADMIN: 4,
};

export function isStaffRole(role: Role): boolean {
  return role !== 'CUSTOMER';
}

/** True when `role` is at least as privileged as `minimum` within the staff hierarchy. */
export function hasAtLeastRole(role: Role, minimum: Role): boolean {
  if (minimum === 'CUSTOMER') return role === 'CUSTOMER';
  return isStaffRole(role) && ROLE_RANK[role] >= ROLE_RANK[minimum];
}
