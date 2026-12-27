import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { redactMongoError } from '../src/config/database.js';
import { parseEnv } from '../src/config/env.js';

describe('environment configuration', () => {
  it('reads required values and trims whitespace', () => {
    const config = parseEnv({
      PORT: '4000',
      NODE_ENV: 'test',
      MONGODB_URI: ' mongodb://localhost:27017 ',
      MONGODB_DB_NAME: ' dharampal_test ',
    });

    assert.deepEqual(config, {
      port: 4000,
      nodeEnv: 'test',
      mongodbUri: 'mongodb://localhost:27017',
      mongodbDbName: 'dharampal_test',
      firebaseServiceAccountPath: '.envsecrets/firebase-service-account.json',
      staffUids: new Set(),
    });
    assert.equal(config.staffUids.size, 0);
  });

  it('parses a comma-separated staff UID allowlist and ignores blanks', () => {
    const config = parseEnv({
      MONGODB_URI: 'mongodb://localhost:27017',
      MONGODB_DB_NAME: 'dharampal_test',
      STAFF_UIDS: ' staff-1, staff-2 ,, staff-1 , ',
    });

    assert.deepEqual([...config.staffUids].sort(), ['staff-1', 'staff-2']);
    assert.equal(config.staffUids.has('patient-1'), false);
  });

  it('defaults the staff allowlist to empty when STAFF_UIDS is unset or blank', () => {
    for (const source of [
      { MONGODB_URI: 'mongodb://localhost:27017', MONGODB_DB_NAME: 'dharampal_test' },
      {
        MONGODB_URI: 'mongodb://localhost:27017',
        MONGODB_DB_NAME: 'dharampal_test',
        STAFF_UIDS: '   ',
      },
    ]) {
      const config = parseEnv(source);
      assert.equal(config.staffUids.size, 0);
    }
  });

  it('reads a custom Firebase service account path', () => {
    const config = parseEnv({
      MONGODB_URI: 'mongodb://localhost:27017',
      MONGODB_DB_NAME: 'dharampal_test',
      FIREBASE_SERVICE_ACCOUNT_PATH: ' /secure/firebase.json ',
    });

    assert.equal(config.firebaseServiceAccountPath, '/secure/firebase.json');
  });

  it('rejects a missing MONGODB_URI without echoing secrets', () => {
    assert.throws(
      () => parseEnv({ MONGODB_DB_NAME: 'dharampal' }),
      /MONGODB_URI is required/,
    );
  });

  it('rejects invalid MongoDB URI schemes without leaking the value', () => {
    const secretUri = 'postgres://user:supersecret@host/db';

    assert.throws(
      () => parseEnv({ MONGODB_URI: secretUri, MONGODB_DB_NAME: 'dharampal' }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /must start with mongodb/);
        assert.ok(!error.message.includes(secretUri));
        assert.ok(!error.message.includes('supersecret'));
        return true;
      },
    );
  });

  it('rejects a missing MONGODB_DB_NAME', () => {
    assert.throws(
      () => parseEnv({ MONGODB_URI: 'mongodb://localhost:27017' }),
      /MONGODB_DB_NAME is required/,
    );
  });
});

describe('redactMongoError', () => {
  it('removes the URI and password from error messages', () => {
    const uri = 'mongodb+srv://appuser:s3cr3tPass@cluster.example.net/dharampal?retryWrites=true';
    const error = new Error(
      `Authentication failed for ${uri} (password s3cr3tPass was rejected)`,
    );

    const message = redactMongoError(error, uri);

    assert.ok(!message.includes(uri));
    assert.ok(!message.includes('s3cr3tPass'));
    assert.match(message, /Authentication failed/);
  });
});
