import { isStaffRole, type Role } from './roles';

/**
 * Single source of truth for "which role may do what" inside an organization.
 * The API enforces it (requirePermission middleware); the web app reads the
 * same map to decide which buttons to show.
 */
export const PERMISSIONS = {
  'org.read': ['ADMIN', 'MANAGER', 'TEAM_LEAD', 'AGENT', 'CUSTOMER'],
  'org.update': ['ADMIN'],
  'members.read': ['ADMIN', 'MANAGER', 'TEAM_LEAD', 'AGENT'],
  'members.manage': ['ADMIN', 'MANAGER'],
  'invitations.manage': ['ADMIN', 'MANAGER'],
  'teams.read': ['ADMIN', 'MANAGER', 'TEAM_LEAD', 'AGENT'],
  'teams.manage': ['ADMIN', 'MANAGER'],
  /** TEAM_LEAD may manage members only of teams they belong to (checked per resource). */
  'teams.members.manage': ['ADMIN', 'MANAGER', 'TEAM_LEAD'],
  'customers.read': ['ADMIN', 'MANAGER', 'TEAM_LEAD', 'AGENT'],
  'customers.write': ['ADMIN', 'MANAGER', 'TEAM_LEAD', 'AGENT'],
  'customers.delete': ['ADMIN', 'MANAGER'],
  /** Customers may use tickets too, but the service limits them to their own tickets and public replies. */
  'tickets.use': ['ADMIN', 'MANAGER', 'TEAM_LEAD', 'AGENT', 'CUSTOMER'],
  /** See every ticket of the organization, internal notes and history. */
  'tickets.staff': ['ADMIN', 'MANAGER', 'TEAM_LEAD', 'AGENT'],
  /** Assign tickets to anyone; agents may only assign to themselves or unassign themselves. */
  'tickets.assign.any': ['ADMIN', 'MANAGER', 'TEAM_LEAD'],
  /** Phase 4 */
  'settings.read': ['ADMIN', 'MANAGER', 'TEAM_LEAD', 'AGENT'],
  'settings.manage': ['ADMIN'],
  'notifications.use': ['ADMIN', 'MANAGER', 'TEAM_LEAD', 'AGENT'],
  'analytics.read': ['ADMIN', 'MANAGER', 'TEAM_LEAD'],
  'audit.read': ['ADMIN', 'MANAGER'],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role, permission: Permission): boolean {
  return (PERMISSIONS[permission] as readonly Role[]).includes(role);
}

/**
 * Roles an actor may grant through invitations or role changes.
 * Admins may grant any staff role (including Admin). Managers may grant only
 * roles below their own. Customer is never granted this way: customers join
 * through the portal or are created by staff as customer records.
 */
export function assignableRoles(actor: Role): Role[] {
  if (actor === 'ADMIN') return ['ADMIN', 'MANAGER', 'TEAM_LEAD', 'AGENT'];
  if (actor === 'MANAGER') return ['TEAM_LEAD', 'AGENT'];
  return [];
}

export function canAssignRole(actor: Role, target: Role): boolean {
  return isStaffRole(target) && assignableRoles(actor).includes(target);
}

/**
 * Whether an actor may change or remove another member whose current role is
 * `targetRole`. Admins may manage anyone; managers may manage team leads,
 * agents and customer accounts, never admins or other managers.
 */
export function canManageMember(actor: Role, targetRole: Role): boolean {
  if (actor === 'ADMIN') return true;
  if (actor === 'MANAGER') return targetRole === 'TEAM_LEAD' || targetRole === 'AGENT' || targetRole === 'CUSTOMER';
  return false;
}
