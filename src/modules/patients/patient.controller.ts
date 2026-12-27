import type { FastifyReply, FastifyRequest } from 'fastify';
import type {
  AuthenticatedPatient,
  CreatePatientProfileInput,
  UpdatePatientProfileInput,
} from './patient.types.js';
import {
  DuplicatePatientProfileError,
  PatientProfileNotFoundError,
  PatientValidationError,
} from './patient.types.js';
import type { PatientService } from './patient.service.js';

function getAuthenticatedPatient(request: FastifyRequest): AuthenticatedPatient {
  const user = request.authUser;
  if (!user) {
    throw new Error('Authenticated user is missing on a protected patient route.');
  }

  return {
    firebaseUid: user.uid,
    ...(user.email !== undefined && { email: user.email }),
    ...(user.phoneNumber !== undefined && { phoneNumber: user.phoneNumber }),
  };
}

function handleError(error: unknown, request: FastifyRequest, reply: FastifyReply): FastifyReply {
  if (error instanceof PatientValidationError) {
    return reply.code(400).send({ status: 'error', message: error.message });
  }
  if (error instanceof PatientProfileNotFoundError) {
    return reply.code(404).send({ status: 'error', message: 'Patient profile not found' });
  }
  if (error instanceof DuplicatePatientProfileError) {
    return reply.code(409).send({ status: 'error', message: 'Patient profile already exists' });
  }

  request.log.error({ err: error }, 'Unexpected error while processing patient profile');
  return reply.code(500).send({ status: 'error', message: 'Internal server error' });
}

export function createPatientController(patients: PatientService) {
  return {
    async createProfile(
      request: FastifyRequest<{ Body: CreatePatientProfileInput }>,
      reply: FastifyReply,
    ) {
      try {
        const profile = await patients.createProfile(
          getAuthenticatedPatient(request),
          request.body,
        );
        return reply.code(201).send({
          status: 'ok',
          message: 'Patient profile created',
          patient: profile,
        });
      } catch (error) {
        return handleError(error, request, reply);
      }
    },

    async getProfile(request: FastifyRequest, reply: FastifyReply) {
      try {
        const firebaseUid = getAuthenticatedPatient(request).firebaseUid;
        const profile = await patients.getProfile(firebaseUid);
        return reply.code(200).send({ status: 'ok', patient: profile });
      } catch (error) {
        return handleError(error, request, reply);
      }
    },

    async updateProfile(
      request: FastifyRequest<{ Body: UpdatePatientProfileInput }>,
      reply: FastifyReply,
    ) {
      try {
        const profile = await patients.updateProfile(
          getAuthenticatedPatient(request),
          request.body,
        );
        return reply.code(200).send({
          status: 'ok',
          message: 'Patient profile updated',
          patient: profile,
        });
      } catch (error) {
        return handleError(error, request, reply);
      }
    },
  };
}
