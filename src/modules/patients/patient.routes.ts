import type { FastifyInstance } from 'fastify';
import { createAuthMiddleware, type TokenVerifier } from '../../middleware/auth.js';
import { createPatientController } from './patient.controller.js';
import type { PatientService } from './patient.service.js';
import type { CreatePatientProfileInput, UpdatePatientProfileInput } from './patient.types.js';
import { createPatientProfileSchema, updatePatientProfileSchema } from './patient.validation.js';

export interface PatientRoutesOptions {
  auth: TokenVerifier;
  patients: PatientService;
}

export function registerPatientRoutes(
  app: FastifyInstance,
  { auth, patients }: PatientRoutesOptions,
): void {
  const authenticate = createAuthMiddleware(auth);
  const controller = createPatientController(patients);

  app.post<{ Body: CreatePatientProfileInput }>(
    '/patients/me',
    {
      onRequest: authenticate,
      schema: createPatientProfileSchema,
    },
    controller.createProfile,
  );

  app.get('/patients/me', { onRequest: authenticate }, controller.getProfile);

  app.patch<{ Body: UpdatePatientProfileInput }>(
    '/patients/me',
    {
      onRequest: authenticate,
      schema: updatePatientProfileSchema,
    },
    controller.updateProfile,
  );
}
