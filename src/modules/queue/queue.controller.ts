import type { FastifyReply, FastifyRequest } from 'fastify';
import { AppointmentNotFoundError } from '../appointments/appointment.types.js';
import { DoctorNotFoundError } from '../doctors/doctor.types.js';
import { PatientProfileNotFoundError } from '../patients/patient.types.js';
import type { QueueService } from './queue.service.js';
import {
  QueueConflictError,
  QueueForbiddenError,
  QueueNotFoundError,
  QueuePatientNotFoundError,
  QueueValidationError,
  type CreateQueueEntryInput,
  type ListQueueEntriesFilters,
} from './queue.types.js';

function getAuthenticatedUid(request: FastifyRequest): string {
  const user = request.authUser;
  if (!user) {
    throw new Error('Authenticated user is missing on a protected queue route.');
  }
  return user.uid;
}

function handleError(error: unknown, request: FastifyRequest, reply: FastifyReply): FastifyReply {
  if (error instanceof QueueValidationError) {
    return reply.code(400).send({ status: 'error', message: error.message });
  }
  if (error instanceof PatientProfileNotFoundError) {
    return reply.code(404).send({ status: 'error', message: 'Patient profile not found' });
  }
  if (error instanceof QueuePatientNotFoundError) {
    return reply.code(404).send({ status: 'error', message: 'Patient not found' });
  }
  if (error instanceof DoctorNotFoundError) {
    return reply.code(404).send({ status: 'error', message: 'Doctor not found' });
  }
  if (error instanceof AppointmentNotFoundError) {
    return reply.code(404).send({ status: 'error', message: 'Appointment not found' });
  }
  if (error instanceof QueueNotFoundError) {
    return reply.code(404).send({ status: 'error', message: 'Queue entry not found' });
  }
  if (error instanceof QueueForbiddenError) {
    return reply.code(403).send({
      status: 'error',
      message: 'You do not have access to this queue entry',
    });
  }
  if (error instanceof QueueConflictError) {
    return reply.code(409).send({ status: 'error', message: error.message });
  }

  request.log.error({ err: error }, 'Unexpected error while processing queue');
  return reply.code(500).send({ status: 'error', message: 'Internal server error' });
}

export function createQueueController(queue: QueueService) {
  return {
    async createQueueEntry(
      request: FastifyRequest<{ Body: CreateQueueEntryInput }>,
      reply: FastifyReply,
    ) {
      try {
        const queueEntry = await queue.createQueueEntry(request.body);
        return reply.code(201).send({
          status: 'ok',
          message: 'Queue entry created',
          queueEntry,
        });
      } catch (error) {
        return handleError(error, request, reply);
      }
    },

    async listQueueEntries(
      request: FastifyRequest<{ Querystring: ListQueueEntriesFilters }>,
      reply: FastifyReply,
    ) {
      try {
        const queueEntries = await queue.listQueueEntries(request.query);
        return reply.code(200).send({ status: 'ok', queueEntries });
      } catch (error) {
        return handleError(error, request, reply);
      }
    },

    async getQueueEntry(
      request: FastifyRequest<{ Params: { id: string } }>,
      reply: FastifyReply,
    ) {
      try {
        const queueEntry = await queue.getQueueEntry(request.params.id);
        return reply.code(200).send({ status: 'ok', queueEntry });
      } catch (error) {
        return handleError(error, request, reply);
      }
    },

    async callQueueEntry(
      request: FastifyRequest<{ Params: { id: string } }>,
      reply: FastifyReply,
    ) {
      try {
        const queueEntry = await queue.callQueueEntry(request.params.id);
        return reply.code(200).send({
          status: 'ok',
          message: 'Patient called',
          queueEntry,
        });
      } catch (error) {
        return handleError(error, request, reply);
      }
    },

    async serveQueueEntry(
      request: FastifyRequest<{ Params: { id: string } }>,
      reply: FastifyReply,
    ) {
      try {
        const queueEntry = await queue.serveQueueEntry(request.params.id);
        return reply.code(200).send({
          status: 'ok',
          message: 'Patient is now being served',
          queueEntry,
        });
      } catch (error) {
        return handleError(error, request, reply);
      }
    },

    async completeQueueEntry(
      request: FastifyRequest<{ Params: { id: string } }>,
      reply: FastifyReply,
    ) {
      try {
        const queueEntry = await queue.completeQueueEntry(request.params.id);
        return reply.code(200).send({
          status: 'ok',
          message: 'Queue entry completed',
          queueEntry,
        });
      } catch (error) {
        return handleError(error, request, reply);
      }
    },

    async skipQueueEntry(
      request: FastifyRequest<{ Params: { id: string } }>,
      reply: FastifyReply,
    ) {
      try {
        const queueEntry = await queue.skipQueueEntry(request.params.id);
        return reply.code(200).send({
          status: 'ok',
          message: 'Queue entry skipped',
          queueEntry,
        });
      } catch (error) {
        return handleError(error, request, reply);
      }
    },

    async cancelQueueEntry(
      request: FastifyRequest<{ Params: { id: string } }>,
      reply: FastifyReply,
    ) {
      try {
        const queueEntry = await queue.cancelQueueEntry(request.params.id);
        return reply.code(200).send({
          status: 'ok',
          message: 'Queue entry cancelled',
          queueEntry,
        });
      } catch (error) {
        return handleError(error, request, reply);
      }
    },

    async markQueueEntryEmergency(
      request: FastifyRequest<{ Params: { id: string } }>,
      reply: FastifyReply,
    ) {
      try {
        const queueEntry = await queue.markQueueEntryEmergency(request.params.id);
        return reply.code(200).send({
          status: 'ok',
          message: 'Queue entry marked as emergency',
          queueEntry,
        });
      } catch (error) {
        return handleError(error, request, reply);
      }
    },

    async listMyActiveQueueEntries(request: FastifyRequest, reply: FastifyReply) {
      try {
        const queueEntries = await queue.listMyActiveQueueEntries(
          getAuthenticatedUid(request),
        );
        return reply.code(200).send({ status: 'ok', queueEntries });
      } catch (error) {
        return handleError(error, request, reply);
      }
    },

    async getMyQueueStatus(
      request: FastifyRequest<{ Params: { id: string } }>,
      reply: FastifyReply,
    ) {
      try {
        const view = await queue.getMyQueueStatus(
          getAuthenticatedUid(request),
          request.params.id,
        );
        return reply.code(200).send({ status: 'ok', ...view });
      } catch (error) {
        return handleError(error, request, reply);
      }
    },
  };
}
