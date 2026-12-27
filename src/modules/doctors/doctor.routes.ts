import type { FastifyInstance } from 'fastify';
import { createAuthMiddleware, type TokenVerifier } from '../../middleware/auth.js';
import { createStaffMiddleware } from '../../middleware/staff.js';
import { createDoctorController } from './doctor.controller.js';
import type { DoctorService } from './doctor.service.js';
import type { CreateDoctorInput, UpdateDoctorInput } from './doctor.types.js';
import { createDoctorSchema, getDoctorSchema, updateDoctorSchema } from './doctor.validation.js';

export interface DoctorRoutesOptions {
  auth: TokenVerifier;
  staffUids: ReadonlySet<string>;
  doctors: DoctorService;
}

export function registerDoctorRoutes(
  app: FastifyInstance,
  { auth, staffUids, doctors }: DoctorRoutesOptions,
): void {
  const authenticate = createAuthMiddleware(auth);
  const requireStaff = createStaffMiddleware(staffUids);
  const controller = createDoctorController(doctors);

  app.get('/doctors', { onRequest: authenticate }, controller.listDoctors);

  app.get<{ Params: { id: string } }>(
    '/doctors/:id',
    { onRequest: authenticate, schema: getDoctorSchema },
    controller.getDoctor,
  );

  app.post<{ Body: CreateDoctorInput }>(
    '/doctors',
    {
      // Hooks run in order: authentication first, then server-side staff allowlist,
      // both before request body validation.
      onRequest: [authenticate, requireStaff],
      schema: createDoctorSchema,
    },
    controller.createDoctor,
  );

  app.patch<{ Params: { id: string }; Body: UpdateDoctorInput }>(
    '/doctors/:id',
    {
      onRequest: [authenticate, requireStaff],
      schema: updateDoctorSchema,
    },
    controller.updateDoctor,
  );
}
