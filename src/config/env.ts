import 'dotenv/config';

export type NodeEnv = 'development' | 'production' | 'test';

export interface EnvConfig {
  port: number;
  nodeEnv: NodeEnv;
  mongodbUri: string;
  mongodbDbName: string;
  firebaseServiceAccountPath: string;
  staffUids: ReadonlySet<string>;
}

const VALID_NODE_ENVS: readonly NodeEnv[] = ['development', 'production', 'test'];
const DEFAULT_FIREBASE_SERVICE_ACCOUNT_PATH = '.envsecrets/firebase-service-account.json';

function parseStaffUids(raw: string | undefined): ReadonlySet<string> {
  if (!raw) return new Set();

  return new Set(
    raw
      .split(',')
      .map((uid) => uid.trim())
      .filter((uid) => uid.length > 0),
  );
}

export function parseEnv(source: NodeJS.ProcessEnv = process.env): EnvConfig {
  const rawPort = source.PORT ?? '3000';
  const port = Number(rawPort);

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT "${rawPort}". Expected an integer between 1 and 65535.`);
  }

  const rawNodeEnv = source.NODE_ENV ?? 'development';
  if (!VALID_NODE_ENVS.includes(rawNodeEnv as NodeEnv)) {
    throw new Error(
      `Invalid NODE_ENV "${rawNodeEnv}". Expected one of: ${VALID_NODE_ENVS.join(', ')}.`,
    );
  }

  const mongodbUri = source.MONGODB_URI?.trim();
  if (!mongodbUri) {
    throw new Error('MONGODB_URI is required.');
  }
  // Never include the URI value in error messages; it may contain credentials.
  if (!/^mongodb(\+srv)?:\/\//.test(mongodbUri)) {
    throw new Error('MONGODB_URI must start with mongodb:// or mongodb+srv://.');
  }

  const mongodbDbName = source.MONGODB_DB_NAME?.trim();
  if (!mongodbDbName) {
    throw new Error('MONGODB_DB_NAME is required.');
  }

  const firebaseServiceAccountPath =
    source.FIREBASE_SERVICE_ACCOUNT_PATH?.trim() || DEFAULT_FIREBASE_SERVICE_ACCOUNT_PATH;

  return {
    port,
    nodeEnv: rawNodeEnv as NodeEnv,
    mongodbUri,
    mongodbDbName,
    firebaseServiceAccountPath,
    staffUids: parseStaffUids(source.STAFF_UIDS),
  };
}

export const env = parseEnv();
