import type { CustomerInput, Paginated } from '@carebridge/shared';
import type { AppContext } from '../../context';
import type { Prisma } from '../../generated/prisma/client';
import { audit, type AuditContext } from '../../lib/audit';
import { AppError } from '../../lib/errors';
import { isUniqueViolation } from '../../lib/validation';

export interface CustomerView {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  company: string | null;
  notes: string | null;
  hasPortalAccount: boolean;
  createdAt: string;
  updatedAt: string;
}

type CustomerRow = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  company: string | null;
  notes: string | null;
  userId: string | null;
  createdAt: Date;
  updatedAt: Date;
};

function toView(c: CustomerRow): CustomerView {
  return {
    id: c.id,
    name: c.name,
    email: c.email,
    phone: c.phone,
    company: c.company,
    notes: c.notes,
    hasPortalAccount: c.userId !== null,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

const customerNotFound = () => new AppError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found');
const emailTaken = () => new AppError(409, 'CUSTOMER_EXISTS', 'A customer with this email already exists');

export class CustomersService {
  constructor(private readonly ctx: AppContext) {}

  async list(organizationId: string, q: { search?: string; page: number; pageSize: number }): Promise<Paginated<CustomerView>> {
    const where: Prisma.CustomerWhereInput = {
      organizationId,
      ...(q.search && {
        OR: [
          { name: { contains: q.search, mode: 'insensitive' } },
          { email: { contains: q.search, mode: 'insensitive' } },
          { company: { contains: q.search, mode: 'insensitive' } },
        ],
      }),
    };
    const [total, rows] = await this.ctx.prisma.$transaction([
      this.ctx.prisma.customer.count({ where }),
      this.ctx.prisma.customer.findMany({
        where,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return { items: rows.map(toView), page: q.page, pageSize: q.pageSize, total };
  }

  async get(organizationId: string, id: string): Promise<CustomerView> {
    const c = await this.ctx.prisma.customer.findFirst({ where: { id, organizationId } });
    if (!c) throw customerNotFound();
    return toView(c);
  }

  async create(organizationId: string, input: CustomerInput, ac?: AuditContext): Promise<CustomerView> {
    // If this person already uses the portal as a customer of this org, link the record.
    const portalUser = await this.ctx.prisma.user.findFirst({
      where: { email: input.email, memberships: { some: { organizationId, role: 'CUSTOMER' } } },
      select: { id: true },
    });
    try {
      const c = await this.ctx.prisma.$transaction(async (tx) => {
        const created = await tx.customer.create({ data: { organizationId, ...input, userId: portalUser?.id ?? null } });
        await audit(tx, { organizationId, actorId: ac?.actorId ?? null, action: 'customer.created', targetType: 'customer', targetId: created.id, metadata: { email: created.email }, ipAddress: ac?.ip });
        return created;
      });
      return toView(c);
    } catch (err) {
      if (isUniqueViolation(err)) throw emailTaken();
      throw err;
    }
  }

  async update(organizationId: string, id: string, input: Partial<CustomerInput>, ac?: AuditContext): Promise<CustomerView> {
    const existing = await this.ctx.prisma.customer.findFirst({ where: { id, organizationId } });
    if (!existing) throw customerNotFound();
    if (existing.userId && input.email !== undefined && input.email !== existing.email) {
      throw new AppError(400, 'EMAIL_MANAGED_BY_ACCOUNT', "This customer's email comes from their portal account and cannot be changed here");
    }
    try {
      const c = await this.ctx.prisma.$transaction(async (tx) => {
        const updated = await tx.customer.update({ where: { id: existing.id }, data: input });
        await audit(tx, { organizationId, actorId: ac?.actorId ?? null, action: 'customer.updated', targetType: 'customer', targetId: existing.id, metadata: { fields: Object.keys(input) }, ipAddress: ac?.ip });
        return updated;
      });
      return toView(c);
    } catch (err) {
      if (isUniqueViolation(err)) throw emailTaken();
      throw err;
    }
  }

  /** Deleting a customer also removes their portal access to this organization (not their user account). */
  async remove(organizationId: string, id: string, ac?: AuditContext): Promise<void> {
    await this.ctx.prisma.$transaction(async (tx) => {
      const c = await tx.customer.findFirst({ where: { id, organizationId } });
      if (!c) throw customerNotFound();
      const tickets = await tx.ticket.count({ where: { organizationId, customerId: c.id } });
      if (tickets > 0) {
        throw new AppError(409, 'CUSTOMER_HAS_TICKETS', 'This customer has tickets and cannot be deleted; their history must be kept');
      }
      if (c.userId) {
        await tx.membership.deleteMany({ where: { organizationId, userId: c.userId, role: 'CUSTOMER' } });
      }
      await tx.customer.delete({ where: { id: c.id } });
      await audit(tx, { organizationId, actorId: ac?.actorId ?? null, action: 'customer.deleted', targetType: 'customer', targetId: c.id, metadata: { email: c.email }, ipAddress: ac?.ip });
    });
  }
}
