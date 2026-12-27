import { MongoClient, type Db } from 'mongodb';

export function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 11000
  );
}

export interface Database {
  readonly db: Db;
  ping(): Promise<void>;
  close(): Promise<void>;
}

export interface DatabaseOptions {
  uri: string;
  dbName: string;
  serverSelectionTimeoutMS?: number;
}

export async function connectDatabase(options: DatabaseOptions): Promise<Database> {
  const client = new MongoClient(options.uri, {
    appName: 'dharampal-care-backend',
    serverSelectionTimeoutMS: options.serverSelectionTimeoutMS ?? 10_000,
  });

  try {
    await client.connect();
    const db = client.db(options.dbName);
    await db.command({ ping: 1 });

    return {
      db,
      async ping(): Promise<void> {
        await db.command({ ping: 1 });
      },
      async close(): Promise<void> {
        await client.close();
      },
    };
  } catch (error) {
    await client.close().catch(() => undefined);
    throw error;
  }
}

/**
 * Removes credentials from an error message before it is logged.
 * Strips the full URI and the password in both raw and decoded forms.
 */
export function redactMongoError(error: unknown, uri: string): string {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const secrets: string[] = [uri];

  try {
    const parsed = new URL(uri);
    if (parsed.password) {
      secrets.push(parsed.password);
      secrets.push(decodeURIComponent(parsed.password));
    }
  } catch {
    // If the URI cannot be parsed, redacting the full URI is still enough.
  }

  let message = rawMessage;
  for (const secret of secrets) {
    if (secret) message = message.split(secret).join('[redacted]');
  }
  return message;
}
