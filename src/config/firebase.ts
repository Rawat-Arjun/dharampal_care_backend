import { readFileSync } from 'node:fs';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import type { TokenVerifier } from '../middleware/auth.js';

interface ServiceAccountFile {
  project_id: string;
  client_email: string;
  private_key: string;
}

function isServiceAccountFile(value: unknown): value is ServiceAccountFile {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.project_id === 'string' &&
    candidate.project_id.length > 0 &&
    typeof candidate.client_email === 'string' &&
    candidate.client_email.length > 0 &&
    typeof candidate.private_key === 'string' &&
    candidate.private_key.includes('BEGIN PRIVATE KEY')
  );
}

/**
 * Initializes the Firebase Admin SDK from a service account JSON file.
 * Error messages only reference the file path and never include credentials.
 */
export function initializeFirebase(serviceAccountPath: string): TokenVerifier {
  let raw: string;
  try {
    raw = readFileSync(serviceAccountPath, 'utf8');
  } catch {
    throw new Error(
      `Unable to read Firebase service account file at "${serviceAccountPath}".`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(
      `Firebase service account file at "${serviceAccountPath}" is not valid JSON.`,
    );
  }

  if (!isServiceAccountFile(parsed)) {
    throw new Error(
      `Firebase service account file at "${serviceAccountPath}" is missing required fields.`,
    );
  }

  const app =
    getApps()[0] ??
    initializeApp({
      credential: cert({
        projectId: parsed.project_id,
        clientEmail: parsed.client_email,
        privateKey: parsed.private_key,
      }),
    });

  const auth = getAuth(app);

  return {
    verifyIdToken: (token: string) => auth.verifyIdToken(token),
  };
}
