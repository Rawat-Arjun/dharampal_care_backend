import type { FastifyReply, FastifyRequest } from 'fastify';

/**
 * Authorizes staff-only operations using a server-side allowlist of Firebase UIDs.
 * The UID comes only from the verified Firebase token (request.authUser), never
 * from request bodies, query parameters or headers such as client-supplied roles.
 */
export function createStaffMiddleware(staffUids: ReadonlySet<string>) {
  return async function requireStaff(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<void> {
    const user = request.authUser;
    if (!user) {
      reply.code(401).send({ status: 'error', message: 'Unauthorized' });
      return;
    }

    if (!staffUids.has(user.uid)) {
      reply.code(403).send({ status: 'error', message: 'Forbidden: staff access required' });
    }
  };
}
