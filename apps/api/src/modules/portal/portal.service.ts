import type { OrganizationSummary } from '@carebridge/shared';
import type { AppContext } from '../../context';
import { audit } from '../../lib/audit';
import { AppError, forbidden } from '../../lib/errors';
import { isUniqueViolation } from '../../lib/validation';
import { toOrganizationSummary } from '../organizations/organizations.service';

const orgNotFound = () => new AppError(404, 'ORG_NOT_FOUND', 'Organization not found');

/** Customer self-service entry point: /portal/:slug. */
export class PortalService {
  constructor(private readonly ctx: AppContext) {}

  /** Public information needed to render an organization's portal landing page. */
  async info(slug: string) {
    const org = await this.ctx.prisma.organization.findUnique({
      where: { slug: slug.toLowerCase() },
      select: { name: true, slug: true, customerSignupEnabled: true },
    });
    if (!org) throw orgNotFound();
    return org;
  }

  /**
   * A signed-in user joins an organization as a CUSTOMER. Creates the
   * membership and creates or links the customer record in one transaction.
   * Staff of the organization cannot also be its customers.
   */
  async join(user: { id: string; email: string; name: string }, slug: string): Promise<OrganizationSummary> {
    const org = await this.ctx.prisma.organization.findUnique({ where: { slug: slug.toLowerCase() } });
    if (!org) throw orgNotFound();
    if (!org.customerSignupEnabled) {
      throw forbidden('This organization does not accept customer sign-ups', 'SIGNUP_DISABLED');
    }

    try {
      await this.ctx.prisma.$transaction(async (tx) => {
        await tx.membership.create({ data: { userId: user.id, organizationId: org.id, role: 'CUSTOMER' } });
        const existing = await tx.customer.findUnique({
          where: { organizationId_email: { organizationId: org.id, email: user.email } },
        });
        if (existing) {
          // Staff created this customer earlier: attach the portal account to it.
          await tx.customer.update({ where: { id: existing.id }, data: { userId: user.id } });
        } else {
          await tx.customer.create({ data: { organizationId: org.id, name: user.name, email: user.email, userId: user.id } });
        }
        await audit(tx, { organizationId: org.id, actorId: user.id, action: 'portal.joined', targetType: 'user', targetId: user.id, metadata: { email: user.email } });
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new AppError(409, 'ALREADY_MEMBER', 'You already have an account in this organization');
      }
      throw err;
    }
    return toOrganizationSummary(org, 'CUSTOMER');
  }
}
