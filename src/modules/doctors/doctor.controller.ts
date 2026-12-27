import type { FastifyReply, FastifyRequest } from 'fastify';
import type { DoctorService } from './doctor.service.js';
import {
  DoctorNotFoundError,
  DoctorValidationError,
  DuplicateDoctorError,
  type CreateDoctorInput,
  type UpdateDoctorInput,
} from './doctor.types.js';

function handleError(error: unknown, request: FastifyRequest, reply: FastifyReply): FastifyReply {
  if (error instanceof DoctorValidationError) {
    return reply.code(400).send({ status: 'error', message: error.message });
  }
  if (error instanceof DoctorNotFoundError) {
    return reply.code(404).send({ status: 'error', message: 'Doctor not found' });
  }
  if (error instanceof DuplicateDoctorError) {
    return reply.code(409).send({
      status: 'error',
      message: 'A doctor with this name and specialization already exists',
    });
  }

  request.log.error({ err: error }, 'Unexpected error while processing doctor');
  return reply.code(500).send({ status: 'error', message: 'Internal server error' });
}

export function createDoctorController(doctors: DoctorService) {
  return {
    async listDoctors(request: FastifyRequest, reply: FastifyReply) {
      try {
        const list = await doctors.listActiveDoctors();
        return reply.code(200).send({ status: 'ok', doctors: list });
      } catch (error) {
        return handleError(error, request, reply);
      }
    },

    async getDoctor(
      request: FastifyRequest<{ Params: { id: string } }>,
      reply: FastifyReply,
    ) {
      try {
        const doctor = await doctors.getDoctorById(request.params.id);
        return reply.code(200).send({ status: 'ok', doctor });
      } catch (error) {
        return handleError(error, request, reply);
      }
    },

    async createDoctor(
      request: FastifyRequest<{ Body: CreateDoctorInput }>,
      reply: FastifyReply,
    ) {
      try {
        const doctor = await doctors.createDoctor(request.body);
        return reply.code(201).send({
          status: 'ok',
          message: 'Doctor created',
          doctor,
        });
      } catch (error) {
        return handleError(error, request, reply);
      }
    },

    async updateDoctor(
      request: FastifyRequest<{ Params: { id: string }; Body: UpdateDoctorInput }>,
      reply: FastifyReply,
    ) {
      try {
        const doctor = await doctors.updateDoctor(request.params.id, request.body);
        return reply.code(200).send({
          status: 'ok',
          message: 'Doctor updated',
          doctor,
        });
      } catch (error) {
        return handleError(error, request, reply);
      }
    },
  };
}
