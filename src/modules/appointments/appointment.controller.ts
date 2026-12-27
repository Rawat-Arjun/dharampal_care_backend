import type { FastifyReply, FastifyRequest } from 'fastify';
import { DoctorNotFoundError } from '../doctors/doctor.types.js';
import { PatientProfileNotFoundError } from '../patients/patient.types.js';
import type { AppointmentService } from './appointment.service.js';
import {
  AppointmentConflictError,
  AppointmentForbiddenError,
  AppointmentNotFoundError,
  AppointmentValidationError,
  type CreateAppointmentInput,
  type UpdateAppointmentStatusInput,
} from './appointment.types.js';

function getAuthenticatedUid(request: FastifyRequest): string {
  const user = request.authUser;
  if (!user) {
    throw new Error('Authenticated user is missing on a protected appointment route.');
  }
  return user.uid;
}

function handleError(error: unknown, request: FastifyRequest, reply: FastifyReply): FastifyReply {
  if (error instanceof AppointmentValidationError) {
    return reply.code(400).send({ status: 'error', message: error.message });
  }
  if (error instanceof PatientProfileNotFoundError) {
    return reply.code(404).send({ status: 'error', message: 'Patient profile not found' });
  }
  if (error instanceof DoctorNotFoundError) {
    return reply.code(404).send({ status: 'error', message: 'Doctor not found' });
  }
  if (error instanceof AppointmentNotFoundError) {
    return reply.code(404).send({ status: 'error', message: 'Appointment not found' });
  }
  if (error instanceof AppointmentForbiddenError) {
    return reply.code(403).send({
      status: 'error',
      message: 'You do not have access to this appointment',
    });
  }
  if (error instanceof AppointmentConflictError) {
    return reply.code(409).send({ status: 'error', message: error.message });
  }

  request.log.error({ err: error }, 'Unexpected error while processing appointment');
  return reply.code(500).send({ status: 'error', message: 'Internal server error' });
}

export function createAppointmentController(appointments: AppointmentService) {
  return {
    async bookAppointment(
      request: FastifyRequest<{ Body: CreateAppointmentInput }>,
      reply: FastifyReply,
    ) {
      try {
        const appointment = await appointments.bookAppointment(
          getAuthenticatedUid(request),
          request.body,
        );
        return reply.code(201).send({
          status: 'ok',
          message: 'Appointment booked',
          appointment,
        });
      } catch (error) {
        return handleError(error, request, reply);
      }
    },

    async listMyAppointments(request: FastifyRequest, reply: FastifyReply) {
      try {
        const list = await appointments.listMyAppointments(getAuthenticatedUid(request));
        return reply.code(200).send({ status: 'ok', appointments: list });
      } catch (error) {
        return handleError(error, request, reply);
      }
    },

    async getMyAppointment(
      request: FastifyRequest<{ Params: { id: string } }>,
      reply: FastifyReply,
    ) {
      try {
        const appointment = await appointments.getMyAppointment(
          getAuthenticatedUid(request),
          request.params.id,
        );
        return reply.code(200).send({ status: 'ok', appointment });
      } catch (error) {
        return handleError(error, request, reply);
      }
    },

    async cancelMyAppointment(
      request: FastifyRequest<{ Params: { id: string } }>,
      reply: FastifyReply,
    ) {
      try {
        const appointment = await appointments.cancelMyAppointment(
          getAuthenticatedUid(request),
          request.params.id,
        );
        return reply.code(200).send({
          status: 'ok',
          message: 'Appointment cancelled',
          appointment,
        });
      } catch (error) {
        return handleError(error, request, reply);
      }
    },

    async listAllAppointments(request: FastifyRequest, reply: FastifyReply) {
      try {
        const list = await appointments.listAllAppointments();
        return reply.code(200).send({ status: 'ok', appointments: list });
      } catch (error) {
        return handleError(error, request, reply);
      }
    },

    async updateAppointmentStatus(
      request: FastifyRequest<{ Params: { id: string }; Body: UpdateAppointmentStatusInput }>,
      reply: FastifyReply,
    ) {
      try {
        const appointment = await appointments.updateAppointmentStatus(
          request.params.id,
          request.body.status,
        );
        return reply.code(200).send({
          status: 'ok',
          message: 'Appointment status updated',
          appointment,
        });
      } catch (error) {
        return handleError(error, request, reply);
      }
    },
  };
}
