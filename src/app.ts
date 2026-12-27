import Fastify, { type FastifyInstance } from 'fastify';

export interface DatabaseHealthCheck {
  ping(): Promise<void>;
}

export interface AppDependencies {
  database: DatabaseHealthCheck;
}

export function buildApp({ database }: AppDependencies): FastifyInstance {
  const app = Fastify({
    logger: true,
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

  return app;
}
