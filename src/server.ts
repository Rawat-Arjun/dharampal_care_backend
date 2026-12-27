import { buildApp } from './app.js';
import { connectDatabase, redactMongoError, type Database } from './config/database.js';
import { env } from './config/env.js';
import { initializeFirebase } from './config/firebase.js';
import type { TokenVerifier } from './middleware/auth.js';

const HOST = '0.0.0.0';

async function start(): Promise<void> {
  let auth: TokenVerifier;
  try {
    auth = initializeFirebase(env.firebaseServiceAccountPath);
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : 'Failed to initialize Firebase Admin.',
    );
    process.exit(1);
  }

  let database: Database;
  try {
    database = await connectDatabase({
      uri: env.mongodbUri,
      dbName: env.mongodbDbName,
    });
  } catch (error) {
    console.error(
      `Failed to connect to MongoDB: ${redactMongoError(error, env.mongodbUri)}`,
    );
    process.exit(1);
  }

  const app = buildApp({ database, auth });
  let shuttingDown = false;

  async function shutdown(signal: NodeJS.Signals): Promise<void> {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, 'Shutting down');

    try {
      await app.close();
      await database.close();
    } catch (error) {
      app.log.error(
        { message: redactMongoError(error, env.mongodbUri) },
        'Error during shutdown',
      );
      process.exitCode = 1;
    }
  }

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  try {
    await app.listen({ host: HOST, port: env.port });
    app.log.info('Connected to MongoDB');
    app.log.info('Firebase Admin initialized');
  } catch (error) {
    app.log.error(error, 'Failed to start server');
    await database.close().catch(() => undefined);
    process.exit(1);
  }
}

await start();
