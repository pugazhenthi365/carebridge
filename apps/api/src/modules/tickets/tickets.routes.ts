import { createMessageSchema, createTicketSchema, listTicketsQuerySchema, updateTicketSchema } from '@carebridge/shared';
import { Router, type Request } from 'express';
import type { AppContext } from '../../context';
import { contentDisposition } from '../../lib/file-type';
import { idParam, parseQuery } from '../../lib/validation';
import { requirePermission } from '../../middleware/org-context';
import { acceptAttachments, uploadedFiles } from '../../middleware/upload';
import { validateBody } from '../../middleware/validate';
import { TicketsService, type TicketActor } from './tickets.service';

function ticketActor(req: Request): TicketActor {
  return {
    membershipId: req.membership!.id,
    organizationId: req.membership!.organizationId,
    role: req.membership!.role,
    userId: req.auth!.user.id,
    userName: req.auth!.user.name,
    userEmail: req.auth!.user.email,
  };
}

/**
 * /api/orgs/:orgId/tickets — used by staff AND customers. Route-level checks
 * only establish "member of this organization"; the service decides which
 * tickets, messages and fields each actor may see or change.
 */
export function ticketsRoutes(ctx: AppContext): Router {
  const router = Router({ mergeParams: true });
  const tickets = new TicketsService(ctx);
  const ticketId = (v: unknown) => idParam(v, 'TICKET_NOT_FOUND', 'Ticket not found');

  router.use(requirePermission('tickets.use'));

  router.get('/', async (req, res) => {
    res.json(await tickets.list(ticketActor(req), parseQuery(listTicketsQuerySchema, req.query)));
  });

  router.post('/', acceptAttachments, validateBody(createTicketSchema), async (req, res) => {
    res.status(201).json({ ticket: await tickets.create(ticketActor(req), req.body, uploadedFiles(req.files)) });
  });

  router.get('/:ticketId', async (req, res) => {
    res.json({ ticket: await tickets.get(ticketActor(req), ticketId(req.params.ticketId)) });
  });

  router.patch('/:ticketId', requirePermission('tickets.staff'), validateBody(updateTicketSchema), async (req, res) => {
    res.json({ ticket: await tickets.update(ticketActor(req), ticketId(req.params.ticketId), req.body) });
  });

  router.post('/:ticketId/messages', acceptAttachments, validateBody(createMessageSchema), async (req, res) => {
    const message = await tickets.addMessage(ticketActor(req), ticketId(req.params.ticketId), req.body, uploadedFiles(req.files));
    res.status(201).json({ message });
  });

  /**
   * Download. Headers make the browser save the file rather than render it, and
   * forbid it from running anything even if it were opened directly.
   */
  router.get('/:ticketId/attachments/:attachmentId', async (req, res) => {
    const attachmentId = idParam(req.params.attachmentId, 'ATTACHMENT_NOT_FOUND', 'Attachment not found');
    const { attachment, data } = await tickets.getAttachment(ticketActor(req), ticketId(req.params.ticketId), attachmentId);
    res.set({
      'Content-Type': attachment.contentType,
      'Content-Length': String(data.byteLength),
      'Content-Disposition': contentDisposition(attachment.fileName),
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
  });

  return router;
}
