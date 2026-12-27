import { buildApp } from './app.js';
import { connectDatabase, redactMongoError, type Database } from './config/database.js';
import { env } from './config/env.js';
import { initializeFirebase } from './config/firebase.js';
import type { TokenVerifier } from './middleware/auth.js';
import { MongoDoctorRepository } from './modules/doctors/doctor.repository.js';
import { DoctorManagementService, type DoctorService } from './modules/doctors/doctor.service.js';
import { MongoPatientRepository } from './modules/patients/patient.repository.js';
import { PatientProfileService, type PatientService } from './modules/patients/patient.service.js';

const HOST = '0.0.0.0';

async function initializeDatabase(): Promise<{
  database: Database;
  patients: PatientService;
  doctors: DoctorService;
}> {
  const database = await connectDatabase({
    uri: env.mongodbUri,
    dbName: env.mongodbDbName,
  });

  try {
    const patientRepository = new MongoPatientRepository(database.db);
    const doctorRepository = new MongoDoctorRepository(database.db);
    await Promise.all([patientRepository.ensureIndexes(), doctorRepository.ensureIndexes()]);

    return {
      database,
      patients: new PatientProfileService(patientRepository),
      doctors: new DoctorManagementService(doctorRepository),
    };
  } catch (error) {
    await database.close().catch(() => undefined);
    throw error;
  }
}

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
  let patients: PatientService;
  let doctors: DoctorService;
  try {
    ({ database, patients, doctors } = await initializeDatabase());
  } catch (error) {
    console.error(
      `Failed to initialize MongoDB: ${redactMongoError(error, env.mongodbUri)}`,
    );
    process.exit(1);
  }

  const app = buildApp({
    database,
    auth,
    patients,
    doctors,
    staffUids: env.staffUids,
  });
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
    app.log.info('Database indexes ensured');
    app.log.info('Firebase Admin initialized');
  } catch (error) {
    app.log.error(error, 'Failed to start server');
    await database.close().catch(() => undefined);
    process.exit(1);
  }
}

await start();
