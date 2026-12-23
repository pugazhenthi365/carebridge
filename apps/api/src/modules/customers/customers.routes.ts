import { customerSchema, listCustomersQuerySchema, updateCustomerSchema } from '@carebridge/shared';
import { Router } from 'express';
import type { AppContext } from '../../context';
import { idParam, parseQuery } from '../../lib/validation';
import { requirePermission } from '../../middleware/org-context';
import { validateBody } from '../../middleware/validate';
import { CustomersService } from './customers.service';

/** /api/orgs/:orgId/customers — staff-side customer management. */
export function customersRoutes(ctx: AppContext): Router {
  const router = Router({ mergeParams: true });
  const customers = new CustomersService(ctx);
  const customerId = (v: unknown) => idParam(v, 'CUSTOMER_NOT_FOUND', 'Customer not found');

  router.get('/', requirePermission('customers.read'), async (req, res) => {
    const q = parseQuery(listCustomersQuerySchema, req.query);
    res.json(await customers.list(req.membership!.organizationId, q));
  });

  router.post('/', requirePermission('customers.write'), validateBody(customerSchema), async (req, res) => {
    res.status(201).json({ customer: await customers.create(req.membership!.organizationId, req.body, { actorId: req.auth!.user.id, ip: req.ip }) });
  });

  router.get('/:customerId', requirePermission('customers.read'), async (req, res) => {
    res.json({ customer: await customers.get(req.membership!.organizationId, customerId(req.params.customerId)) });
  });

  router.patch('/:customerId', requirePermission('customers.write'), validateBody(updateCustomerSchema), async (req, res) => {
    res.json({ customer: await customers.update(req.membership!.organizationId, customerId(req.params.customerId), req.body, { actorId: req.auth!.user.id, ip: req.ip }) });
  });

  router.delete('/:customerId', requirePermission('customers.delete'), async (req, res) => {
    await customers.remove(req.membership!.organizationId, customerId(req.params.customerId), { actorId: req.auth!.user.id, ip: req.ip });
    res.status(204).end();
  });

  return router;
}
