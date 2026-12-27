import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import { createAuthMiddleware, type TokenVerifier } from './middleware/auth.js';
import { registerAppointmentRoutes } from './modules/appointments/appointment.routes.js';
import type { AppointmentService } from './modules/appointments/appointment.service.js';
import { registerDoctorRoutes } from './modules/doctors/doctor.routes.js';
import type { DoctorService } from './modules/doctors/doctor.service.js';
import { registerPatientRoutes } from './modules/patients/patient.routes.js';
import type { PatientService } from './modules/patients/patient.service.js';
import { registerQueueRoutes } from './modules/queue/queue.routes.js';
import type { QueueService } from './modules/queue/queue.service.js';

function describeValidationError(error: FastifyError): string {
  const issue = error.validation?.[0];
  if (!issue) return 'Invalid request body.';

  const params = (issue.params ?? {}) as { additionalProperty?: string; missingProperty?: string };

  if (issue.keyword === 'additionalProperties') {
    return params.additionalProperty
      ? `Unknown field "${params.additionalProperty}" is not allowed.`
      : 'Unknown field is not allowed.';
  }
  if (issue.keyword === 'required') {
    return params.missingProperty ? `"${params.missingProperty}" is required.` : 'A required field is missing.';
  }

  const field = issue.instancePath.replace(/^\//, '');
  return field ? `${field} ${issue.message}` : (issue.message ?? 'Invalid request body.');
}

export interface DatabaseHealthCheck {
  ping(): Promise<void>;
}

export interface AppDependencies {
  database: DatabaseHealthCheck;
  auth: TokenVerifier;
  patients: PatientService;
  doctors: DoctorService;
  appointments: AppointmentService;
  queue: QueueService;
  staffUids: ReadonlySet<string>;
}

export function buildApp({
  database,
  auth,
  patients,
  doctors,
  appointments,
  queue,
  staffUids,
}: AppDependencies): FastifyInstance {
  const app = Fastify({
    logger: true,
    ajv: {
      customOptions: {
        removeAdditional: false,
      },
    },
  });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error.validation) {
      return reply.code(400).send({ status: 'error', message: describeValidationError(error) });
    }
    if (error.statusCode === 400) {
      return reply.code(400).send({ status: 'error', message: 'Invalid request body.' });
    }

    const statusCode =
      error.statusCode && error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : 500;
    request.log.error({ err: error }, 'Unhandled request error');
    return reply.code(statusCode).send({
      status: 'error',
      message: statusCode === 500 ? 'Internal server error' : error.message,
    });
  });

  app.get('/health', async () => {
    return {
      status: 'ok',
      service: 'dharampal-care-backend',
      message: 'Backend is running',
      timestamp: new Date().toISOString(),
    };
  });

  app.get('/health/database', async (request, reply) => {
    try {
      await database.ping();
      return {
        status: 'ok',
        database: 'connected',
        message: 'Database connection is healthy',
        timestamp: new Date().toISOString(),
      };
    } catch {
      // Do not log the raw error; it may contain connection details.
      request.log.error('Database ping failed');
      return reply.code(503).send({
        status: 'error',
        database: 'disconnected',
        message: 'Database connection failed',
        timestamp: new Date().toISOString(),
      });
    }
  });

  app.get(
    '/auth/protected-test',
    { preHandler: createAuthMiddleware(auth) },
    async (request) => {
      return {
        status: 'ok',
        message: 'Authentication successful',
        user: request.authUser,
        timestamp: new Date().toISOString(),
      };
    },
  );

  registerPatientRoutes(app, { auth, patients });
  registerDoctorRoutes(app, { auth, staffUids, doctors });
  registerAppointmentRoutes(app, { auth, staffUids, appointments });
  registerQueueRoutes(app, { auth, staffUids, queue });

  return app;
}
