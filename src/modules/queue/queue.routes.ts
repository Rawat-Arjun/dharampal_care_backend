import type { FastifyInstance } from 'fastify';
import { createAuthMiddleware, type TokenVerifier } from '../../middleware/auth.js';
import { createStaffMiddleware } from '../../middleware/staff.js';
import { createQueueController } from './queue.controller.js';
import type { QueueService } from './queue.service.js';
import type { CreateQueueEntryInput, ListQueueEntriesFilters } from './queue.types.js';
import {
  createQueueEntrySchema,
  listQueueEntriesSchema,
  queueEntryIdSchema,
} from './queue.validation.js';

export interface QueueRoutesOptions {
  auth: TokenVerifier;
  staffUids: ReadonlySet<string>;
  queue: QueueService;
}

export function registerQueueRoutes(
  app: FastifyInstance,
  { auth, staffUids, queue }: QueueRoutesOptions,
): void {
  const authenticate = createAuthMiddleware(auth);
  const requireStaff = createStaffMiddleware(staffUids);
  const controller = createQueueController(queue);

  // Patient APIs
  // Registered before /queue/:id so "me" is never treated as a queue entry id.
  app.get('/queue/me', { onRequest: authenticate }, controller.listMyActiveQueueEntries);

  app.get<{ Params: { id: string } }>(
    '/queue/:id/status',
    { onRequest: authenticate, schema: queueEntryIdSchema },
    controller.getMyQueueStatus,
  );

  // Staff APIs: authenticate first, then enforce the server-side staff UID allowlist.
  app.post<{ Body: CreateQueueEntryInput }>(
    '/queue',
    {
      onRequest: [authenticate, requireStaff],
      schema: createQueueEntrySchema,
    },
    controller.createQueueEntry,
  );

  app.get<{ Querystring: ListQueueEntriesFilters }>(
    '/queue',
    {
      onRequest: [authenticate, requireStaff],
      schema: listQueueEntriesSchema,
    },
    controller.listQueueEntries,
  );

  app.get<{ Params: { id: string } }>(
    '/queue/:id',
    {
      onRequest: [authenticate, requireStaff],
      schema: queueEntryIdSchema,
    },
    controller.getQueueEntry,
  );

  app.patch<{ Params: { id: string } }>(
    '/queue/:id/call',
    {
      onRequest: [authenticate, requireStaff],
      schema: queueEntryIdSchema,
    },
    controller.callQueueEntry,
  );

  app.patch<{ Params: { id: string } }>(
    '/queue/:id/serve',
    {
      onRequest: [authenticate, requireStaff],
      schema: queueEntryIdSchema,
    },
    controller.serveQueueEntry,
  );

  app.patch<{ Params: { id: string } }>(
    '/queue/:id/complete',
    {
      onRequest: [authenticate, requireStaff],
      schema: queueEntryIdSchema,
    },
    controller.completeQueueEntry,
  );

  app.patch<{ Params: { id: string } }>(
    '/queue/:id/skip',
    {
      onRequest: [authenticate, requireStaff],
      schema: queueEntryIdSchema,
    },
    controller.skipQueueEntry,
  );

  app.patch<{ Params: { id: string } }>(
    '/queue/:id/cancel',
    {
      onRequest: [authenticate, requireStaff],
      schema: queueEntryIdSchema,
    },
    controller.cancelQueueEntry,
  );

  app.patch<{ Params: { id: string } }>(
    '/queue/:id/emergency',
    {
      onRequest: [authenticate, requireStaff],
      schema: queueEntryIdSchema,
    },
    controller.markQueueEntryEmergency,
  );
}
