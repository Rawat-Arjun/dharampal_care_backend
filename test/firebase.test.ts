import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { deleteApp, getApps } from 'firebase-admin/app';
import { initializeFirebase } from '../src/config/firebase.js';

describe('initializeFirebase', () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'dharampal-firebase-test-'));

  after(async () => {
    for (const app of getApps()) {
      await deleteApp(app);
    }
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('reports a missing service account file without exposing file contents', () => {
    const missingPath = join(tempDir, 'missing.json');

    assert.throws(
      () => initializeFirebase(missingPath),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /Unable to read Firebase service account file/);
        assert.ok(error.message.includes(missingPath));
        return true;
      },
    );
  });

  it('rejects invalid JSON and incomplete service account files', () => {
    const invalidJsonPath = join(tempDir, 'invalid.json');
    writeFileSync(invalidJsonPath, '{ not valid json');
    assert.throws(() => initializeFirebase(invalidJsonPath), /not valid JSON/);

    const incompletePath = join(tempDir, 'incomplete.json');
    writeFileSync(incompletePath, JSON.stringify({ project_id: 'test-project' }));
    assert.throws(() => initializeFirebase(incompletePath), /missing required fields/);
  });

  it('creates a token verifier from a generated, non-production service account', async () => {
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });

    const serviceAccountPath = join(tempDir, 'fake-service-account.json');
    writeFileSync(
      serviceAccountPath,
      JSON.stringify({
        type: 'service_account',
        project_id: 'dharampal-test-project',
        private_key_id: 'fake-key-id',
        private_key: privateKey,
        client_email: 'firebase-adminsdk@dharampal-test-project.iam.gserviceaccount.com',
        client_id: '1234567890',
      }),
    );

    const verifier = initializeFirebase(serviceAccountPath);
    assert.equal(typeof verifier.verifyIdToken, 'function');

    // The verifier uses the real Firebase Admin SDK, so a malformed token is rejected.
    await assert.rejects(() => verifier.verifyIdToken('not-a-real-id-token'));
  });
});
