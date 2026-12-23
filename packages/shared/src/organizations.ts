import { z } from 'zod';
import { emailSchema, nameSchema } from './auth';
import { STAFF_ROLES, type Role } from './roles';

/** Validation schemas for Phase 2: organizations, members, invitations, teams, customers. */

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function slugify(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/g, '');
}

export const RESERVED_SLUGS = ['api', 'app', 'admin', 'login', 'register', 'portal', 'www', 'help', 'support'] as const;

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, 'Slug must be at least 3 characters')
  .max(50, 'Slug must be at most 50 characters')
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and single hyphens')
  .refine((s) => !(RESERVED_SLUGS as readonly string[]).includes(s), 'This slug is reserved');

export const timeZoneSchema = z.string().trim().min(1).max(64).refine(isValidTimeZone, 'Unknown time zone');

export const uuidSchema = z.uuid('Invalid id');

const orgNameSchema = z.string().trim().min(2, 'Name must be at least 2 characters').max(120, 'Name is too long');

export const createOrganizationSchema = z.object({
  name: orgNameSchema,
  slug: slugSchema.optional(),
  timezone: timeZoneSchema.default('UTC'),
});
export type CreateOrganizationInput = z.infer<typeof createOrganizationSchema>;

export const updateOrganizationSchema = z
  .object({
    name: orgNameSchema.optional(),
    timezone: timeZoneSchema.optional(),
    customerSignupEnabled: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export type UpdateOrganizationInput = z.infer<typeof updateOrganizationSchema>;

const staffRoleSchema = z.enum(STAFF_ROLES as [Role, ...Role[]], { error: 'Choose a staff role' });

export const updateMemberSchema = z
  .object({
    role: staffRoleSchema.optional(),
    status: z.enum(['ACTIVE', 'DISABLED']).optional(),
  })
  .refine((v) => v.role !== undefined || v.status !== undefined, 'Nothing to update');
export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;

export const listMembersQuerySchema = z.object({
  type: z.enum(['staff', 'customer', 'all']).default('staff'),
});

export const createInvitationSchema = z.object({ email: emailSchema, role: staffRoleSchema });
export type CreateInvitationInput = z.infer<typeof createInvitationSchema>;

export const invitationTokenSchema = z.object({ token: z.string().trim().min(20).max(200) });

export const teamSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80, 'Name is too long'),
  description: z.string().trim().max(500, 'Description is too long').optional().nullable(),
});
export type TeamInput = z.infer<typeof teamSchema>;
export const updateTeamSchema = teamSchema.partial().refine((v) => Object.keys(v).length > 0, 'Nothing to update');

export const addTeamMemberSchema = z.object({ membershipId: uuidSchema });

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Must be at most ${max} characters`)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

export const customerSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  phone: optionalText(40),
  company: optionalText(120),
  notes: optionalText(2000),
});
export type CustomerInput = z.infer<typeof customerSchema>;
export const updateCustomerSchema = customerSchema.partial().refine((v) => Object.keys(v).length > 0, 'Nothing to update');

export const listCustomersQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});


/** Response shapes. */
export interface OrganizationSummary {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  customerSignupEnabled: boolean;
  role: Role;
}

export interface MemberView {
  membershipId: string;
  userId: string;
  name: string;
  email: string;
  role: Role;
  status: 'ACTIVE' | 'DISABLED';
  joinedAt: string;
}

export interface Paginated<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}
