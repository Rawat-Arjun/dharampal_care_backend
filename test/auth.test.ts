import assert from 'node:assert/strict';
import { after, describe, it, mock } from 'node:test';
import { buildApp } from '../src/app.js';
import type { TokenVerifier, VerifiedToken } from '../src/middleware/auth.js';
import { createMockAppointmentService, createMockDoctorService, createMockPatientService, createMockQueueService } from './helpers.js';

const database = { ping: async () => undefined };

const decodedToken: VerifiedToken = {
  uid: 'firebase-uid-123',
  email: 'patient@example.com',
  email_verified: true,
  phone_number: '+919999999999',
  name: 'Test Patient',
  picture: 'https://example.com/photo.png',
  firebase: {
    sign_in_provider: 'password',
  },
};

describe('GET /auth/protected-test', () => {
  const verifyIdToken = mock.fn(async (_token: string) => decodedToken);
  const auth: TokenVerifier = { verifyIdToken };
  const app = buildApp({
    database,
    auth,
    patients: createMockPatientService(),
    doctors: createMockDoctorService(),
    appointments: createMockAppointmentService(),
    queue: createMockQueueService(),
    staffUids: new Set(),
  });

  after(async () => {
    await app.close();
  });

  it('returns 401 when the Authorization header is missing', async () => {
    verifyIdToken.mock.resetCalls();

    const response = await app.inject({
      method: 'GET',
      url: '/auth/protected-test',
    });

    assert.equal(response.statusCode, 401);
    assert.deepEqual(response.json(), { status: 'error', message: 'Unauthorized' });
    assert.equal(verifyIdToken.mock.callCount(), 0);
  });

  it('returns 401 for non-Bearer and malformed Authorization headers', async () => {
    verifyIdToken.mock.resetCalls();

    for (const header of ['Basic abc123', 'Bearer', 'Bearer token extra', 'token']) {
      const response = await app.inject({
        method: 'GET',
        url: '/auth/protected-test',
        headers: { authorization: header },
      });

      assert.equal(response.statusCode, 401, `expected 401 for "${header}"`);
      assert.deepEqual(response.json(), { status: 'error', message: 'Unauthorized' });
    }
    assert.equal(verifyIdToken.mock.callCount(), 0);
  });

  it('returns 401 when the token is invalid or expired', async () => {
    const failingVerifier = mock.fn(async (_token: string) => {
      throw new Error('Firebase ID token has expired.');
    });
    const failingApp = buildApp({
      database,
      auth: { verifyIdToken: failingVerifier },
      patients: createMockPatientService(),
      doctors: createMockDoctorService(),
      appointments: createMockAppointmentService(),
      queue: createMockQueueService(),
      staffUids: new Set(),
    });

    try {
      const response = await failingApp.inject({
        method: 'GET',
        url: '/auth/protected-test',
        headers: { authorization: 'Bearer expired-or-invalid-token' },
      });

      assert.equal(response.statusCode, 401);
      assert.deepEqual(response.json(), { status: 'error', message: 'Unauthorized' });
      assert.equal(failingVerifier.mock.callCount(), 1);
      assert.equal(failingVerifier.mock.calls[0]?.arguments[0], 'expired-or-invalid-token');
    } finally {
      await failingApp.close();
    }
  });

  it('attaches the verified user to the request and returns 200', async () => {
    verifyIdToken.mock.resetCalls();

    const response = await app.inject({
      method: 'GET',
      url: '/auth/protected-test',
      headers: { authorization: 'Bearer valid-id-token' },
    });

    assert.equal(response.statusCode, 200);
    assert.match(response.headers['content-type'] ?? '', /^application\/json/);

    const body = response.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.message, 'Authentication successful');
    assert.deepEqual(body.user, {
      uid: 'firebase-uid-123',
      email: 'patient@example.com',
      emailVerified: true,
      phoneNumber: '+919999999999',
      name: 'Test Patient',
      picture: 'https://example.com/photo.png',
      signInProvider: 'password',
    });
    assert.ok(!Number.isNaN(Date.parse(body.timestamp)));
    assert.equal(verifyIdToken.mock.callCount(), 1);
    assert.equal(verifyIdToken.mock.calls[0]?.arguments[0], 'valid-id-token');
  });
});
