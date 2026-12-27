import type { FastifyInstance } from 'fastify';
import { createAuthMiddleware, type TokenVerifier } from '../../middleware/auth.js';
import { createStaffMiddleware } from '../../middleware/staff.js';
import { createAppointmentController } from './appointment.controller.js';
import type { AppointmentService } from './appointment.service.js';
import type {
  CreateAppointmentInput,
  UpdateAppointmentStatusInput,
} from './appointment.types.js';
import {
  appointmentIdSchema,
  createAppointmentSchema,
  updateAppointmentStatusSchema,
} from './appointment.validation.js';

export interface AppointmentRoutesOptions {
  auth: TokenVerifier;
  staffUids: ReadonlySet<string>;
  appointments: AppointmentService;
}

export function registerAppointmentRoutes(
  app: FastifyInstance,
  { auth, staffUids, appointments }: AppointmentRoutesOptions,
): void {
  const authenticate = createAuthMiddleware(auth);
  const requireStaff = createStaffMiddleware(staffUids);
  const controller = createAppointmentController(appointments);

  // Patient APIs
  app.post<{ Body: CreateAppointmentInput }>(
    '/appointments',
    { onRequest: authenticate, schema: createAppointmentSchema },
    controller.bookAppointment,
  );

  // Registered before /appointments/:id so "me" is never treated as an id.
  app.get('/appointments/me', { onRequest: authenticate }, controller.listMyAppointments);

  app.get<{ Params: { id: string } }>(
    '/appointments/:id',
    { onRequest: authenticate, schema: appointmentIdSchema },
    controller.getMyAppointment,
  );

  app.patch<{ Params: { id: string } }>(
    '/appointments/:id/cancel',
    { onRequest: authenticate, schema: appointmentIdSchema },
    controller.cancelMyAppointment,
  );

  // Staff APIs: authenticate first, then enforce the server-side staff UID allowlist.
  app.get(
    '/appointments',
    { onRequest: [authenticate, requireStaff] },
    controller.listAllAppointments,
  );

  app.patch<{ Params: { id: string }; Body: UpdateAppointmentStatusInput }>(
    '/appointments/:id/status',
    {
      onRequest: [authenticate, requireStaff],
      schema: updateAppointmentStatusSchema,
    },
    controller.updateAppointmentStatus,
  );
}
