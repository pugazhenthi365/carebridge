import {
  slugify,
  slugSchema,
  type CreateOrganizationInput,
  type OrganizationSummary,
  type Role,
  type UpdateOrganizationInput,
} from '@carebridge/shared';
import { randomBytes } from 'node:crypto';
import type { AppContext } from '../../context';
import { audit, type AuditContext } from '../../lib/audit';
import { AppError } from '../../lib/errors';
import { isUniqueViolation } from '../../lib/validation';

type OrgRow = { id: string; name: string; slug: string; timezone: string; customerSignupEnabled: boolean };

export function toOrganizationSummary(org: OrgRow, role: Role): OrganizationSummary {
  return {
    id: org.id,
    name: org.name,
    slug: org.slug,
    timezone: org.timezone,
    customerSignupEnabled: org.customerSignupEnabled,
    role,
  };
}

export class OrganizationService {
  constructor(private readonly ctx: AppContext) {}

  /** Creates the organization and makes the creator its first ADMIN, atomically. */
  async create(userId: string, input: CreateOrganizationInput): Promise<OrganizationSummary> {
    const explicitSlug = input.slug !== undefined;
    const base = input.slug ?? this.baseSlug(input.name);

    // An auto-generated slug that collides gets a short random suffix and is retried;
    // a slug the user chose is never silently changed.
    for (let attempt = 0; attempt < 5; attempt++) {
      const slug = attempt === 0 ? base : `${base.slice(0, 44)}-${randomBytes(3).toString('hex')}`;
      try {
        const org = await this.ctx.prisma.$transaction(async (tx) => {
          const created = await tx.organization.create({
            data: {
              name: input.name,
              slug,
              timezone: input.timezone,
              memberships: { create: { userId, role: 'ADMIN' } },
            },
          });
          await audit(tx, { organizationId: created.id, actorId: userId, action: 'organization.created', targetType: 'organization', targetId: created.id, metadata: { name: created.name, slug } });
          return created;
        });
        return toOrganizationSummary(org, 'ADMIN');
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        if (explicitSlug) throw new AppError(409, 'SLUG_TAKEN', 'That organization URL is already taken');
      }
    }
    throw new AppError(409, 'SLUG_TAKEN', 'Could not find a free organization URL; please choose one');
  }

  private baseSlug(name: string): string {
    const slug = slugify(name);
    return slugSchema.safeParse(slug).success ? slug : `org-${slug || randomBytes(3).toString('hex')}`.slice(0, 50);
  }

  async listForUser(userId: string): Promise<OrganizationSummary[]> {
    const memberships = await this.ctx.prisma.membership.findMany({
      where: { userId, status: 'ACTIVE' },
      include: { organization: true },
      orderBy: { createdAt: 'asc' },
    });
    return memberships.map((m) => toOrganizationSummary(m.organization, m.role));
  }

  async get(organizationId: string, role: Role): Promise<OrganizationSummary> {
    const org = await this.ctx.prisma.organization.findUniqueOrThrow({ where: { id: organizationId } });
    return toOrganizationSummary(org, role);
  }

  async update(organizationId: string, role: Role, input: UpdateOrganizationInput, ac: AuditContext): Promise<OrganizationSummary> {
    const org = await this.ctx.prisma.$transaction(async (tx) => {
      const before = await tx.organization.findUniqueOrThrow({ where: { id: organizationId } });
      const after = await tx.organization.update({ where: { id: organizationId }, data: input });
      const changes = Object.fromEntries(
        Object.keys(input).map((k) => [k, { from: before[k as keyof typeof before], to: after[k as keyof typeof after] }]),
      );
      await audit(tx, { organizationId, actorId: ac.actorId, action: 'organization.updated', targetType: 'organization', targetId: organizationId, metadata: changes, ipAddress: ac.ip });
      return after;
    });
    return toOrganizationSummary(org, role);
  }
}
