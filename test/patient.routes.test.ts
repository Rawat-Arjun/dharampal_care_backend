import assert from 'node:assert/strict';
import { after, describe, it, mock } from 'node:test';
import { buildApp } from '../src/app.js';
import type { TokenVerifier, VerifiedToken } from '../src/middleware/auth.js';
import { createMockAppointmentService, createMockDoctorService, createMockQueueService } from './helpers.js';
import type { PatientService } from '../src/modules/patients/patient.service.js';
import {
  DuplicatePatientProfileError,
  PatientProfileNotFoundError,
  PatientValidationError,
  type AuthenticatedPatient,
  type CreatePatientProfileInput,
  type PatientProfile,
  type UpdatePatientProfileInput,
} from '../src/modules/patients/patient.types.js';

const verifiedToken: VerifiedToken = {
  uid: 'firebase-patient-uid',
  email: 'asha@example.com',
  email_verified: true,
  phone_number: '+919876543210',
  firebase: { sign_in_provider: 'password' },
};

const sampleProfile: PatientProfile = {
  id: '64b7f0c2a1b2c3d4e5f60718',
  firebaseUid: 'firebase-patient-uid',
  fullName: 'Asha Patient',
  dateOfBirth: '1990-05-15',
  gender: 'female',
  email: 'asha@example.com',
  phoneNumber: '+919876543210',
  createdAt: '2026-12-27T10:00:00.000Z',
  updatedAt: '2026-12-27T10:00:00.000Z',
};

type PatientHandlers = {
  createProfile: PatientService['createProfile'];
  getProfile: PatientService['getProfile'];
  updateProfile: PatientService['updateProfile'];
};

function setup(overrides: Partial<PatientHandlers> = {}) {
  const createProfile = mock.fn(
    overrides.createProfile ??
      (async (
        _patient: AuthenticatedPatient,
        _input: CreatePatientProfileInput,
      ): Promise<PatientProfile> => sampleProfile),
  );
  const getProfile = mock.fn(
    overrides.getProfile ??
      (async (_firebaseUid: string): Promise<PatientProfile> => sampleProfile),
  );
  const updateProfile = mock.fn(
    overrides.updateProfile ??
      (async (
        _patient: AuthenticatedPatient,
        _input: UpdatePatientProfileInput,
      ): Promise<PatientProfile> => sampleProfile),
  );
  const patients: PatientService = { createProfile, getProfile, updateProfile };

  const verifyIdToken = mock.fn(async (token: string): Promise<VerifiedToken> => {
    if (token === 'valid-token') return verifiedToken;
    throw new Error('Invalid or expired token');
  });
  const auth: TokenVerifier = { verifyIdToken };

  const app = buildApp({
    database: { ping: async () => undefined },
    auth,
    patients,
    doctors: createMockDoctorService(),
    appointments: createMockAppointmentService(),
    queue: createMockQueueService(),
    staffUids: new Set(),
  });

  return { app, createProfile, getProfile, updateProfile, verifyIdToken };
}

const validCreateBody = {
  fullName: 'Asha Patient',
  dateOfBirth: '1990-05-15',
  gender: 'female',
};

describe('patient profile routes', () => {
  const apps: ReturnType<typeof setup>['app'][] = [];

  function create(overrides: Partial<PatientHandlers> = {}) {
    const context = setup(overrides);
    apps.push(context.app);
    return context;
  }

  after(async () => {
    await Promise.all(apps.map((app) => app.close()));
  });

  it('protects all patient routes with the auth middleware', async () => {
    const { app, createProfile, getProfile, updateProfile } = create();

    const requests = [
      { method: 'POST' as const, url: '/patients/me', payload: validCreateBody },
      { method: 'GET' as const, url: '/patients/me' },
      { method: 'PATCH' as const, url: '/patients/me', payload: { fullName: 'New Name' } },
      { method: 'POST' as const, url: '/patients/me', payload: {} },
    ];

    for (const request of requests) {
      const missing = await app.inject(request);
      assert.equal(missing.statusCode, 401, `missing token for ${request.method} ${request.url}`);
      assert.deepEqual(missing.json(), { status: 'error', message: 'Unauthorized' });

      const invalid = await app.inject({
        ...request,
        headers: { authorization: 'Bearer invalid-token' },
      });
      assert.equal(invalid.statusCode, 401, `invalid token for ${request.method} ${request.url}`);
    }

    assert.equal(createProfile.mock.callCount(), 0);
    assert.equal(getProfile.mock.callCount(), 0);
    assert.equal(updateProfile.mock.callCount(), 0);
  });

  it('creates the profile for the verified Firebase user', async () => {
    const { app, createProfile } = create();

    const response = await app.inject({
      method: 'POST',
      url: '/patients/me',
      headers: { authorization: 'Bearer valid-token' },
      payload: validCreateBody,
    });

    assert.equal(response.statusCode, 201);
    const body = response.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.message, 'Patient profile created');
    assert.deepEqual(body.patient, sampleProfile);

    assert.equal(createProfile.mock.callCount(), 1);
    assert.deepEqual(createProfile.mock.calls[0]?.arguments, [
      {
        firebaseUid: 'firebase-patient-uid',
        email: 'asha@example.com',
        phoneNumber: '+919876543210',
      },
      validCreateBody,
    ]);
  });

  it('rejects client-supplied UID, email, phone or unknown fields on create', async () => {
    const { app, createProfile } = create();

    for (const payload of [
      { ...validCreateBody, firebaseUid: 'attacker-uid' },
      { ...validCreateBody, email: 'attacker@example.com' },
      { ...validCreateBody, phoneNumber: '+910000000000' },
      { ...validCreateBody, unknownField: true },
    ]) {
      const response = await app.inject({
        method: 'POST',
        url: '/patients/me',
        headers: { authorization: 'Bearer valid-token' },
        payload,
      });

      assert.equal(response.statusCode, 400);
      assert.equal(response.json().status, 'error');
    }

    assert.equal(createProfile.mock.callCount(), 0);
  });

  it('rejects invalid create bodies before calling the service', async () => {
    const { app, createProfile } = create();

    for (const payload of [
      { dateOfBirth: '1990-05-15', gender: 'female' },
      { ...validCreateBody, fullName: 'A' },
      { ...validCreateBody, fullName: '   ' },
      { ...validCreateBody, gender: 'unknown' },
      { ...validCreateBody, dateOfBirth: '15-05-1990' },
      { ...validCreateBody, dateOfBirth: '1990-5-15' },
    ]) {
      const response = await app.inject({
        method: 'POST',
        url: '/patients/me',
        headers: { authorization: 'Bearer valid-token' },
        payload,
      });

      assert.equal(response.statusCode, 400, `expected 400 for ${JSON.stringify(payload)}`);
    }

    assert.equal(createProfile.mock.callCount(), 0);
  });

  it('returns 409 when a profile already exists for the Firebase UID', async () => {
    const { app } = create({
      createProfile: async () => {
        throw new DuplicatePatientProfileError();
      },
    });

    const response = await app.inject({
      method: 'POST',
      url: '/patients/me',
      headers: { authorization: 'Bearer valid-token' },
      payload: validCreateBody,
    });

    assert.equal(response.statusCode, 409);
    assert.deepEqual(response.json(), {
      status: 'error',
      message: 'Patient profile already exists',
    });
  });

  it('returns 400 for service-level profile validation errors', async () => {
    const { app } = create({
      createProfile: async () => {
        throw new PatientValidationError('dateOfBirth cannot be in the future.');
      },
    });

    const response = await app.inject({
      method: 'POST',
      url: '/patients/me',
      headers: { authorization: 'Bearer valid-token' },
      payload: validCreateBody,
    });

    assert.equal(response.statusCode, 400);
    assert.deepEqual(response.json(), {
      status: 'error',
      message: 'dateOfBirth cannot be in the future.',
    });
  });

  it('fetches the logged-in patient profile', async () => {
    const { app, getProfile } = create();

    const response = await app.inject({
      method: 'GET',
      url: '/patients/me',
      headers: { authorization: 'Bearer valid-token' },
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { status: 'ok', patient: sampleProfile });
    assert.deepEqual(getProfile.mock.calls[0]?.arguments, ['firebase-patient-uid']);
  });

  it('returns 404 when the logged-in patient has no profile', async () => {
    const { app } = create({
      getProfile: async () => {
        throw new PatientProfileNotFoundError();
      },
    });

    const response = await app.inject({
      method: 'GET',
      url: '/patients/me',
      headers: { authorization: 'Bearer valid-token' },
    });

    assert.equal(response.statusCode, 404);
    assert.deepEqual(response.json(), {
      status: 'error',
      message: 'Patient profile not found',
    });
  });

  it('updates allowed profile fields for the logged-in patient', async () => {
    const { app, updateProfile } = create();

    const response = await app.inject({
      method: 'PATCH',
      url: '/patients/me',
      headers: { authorization: 'Bearer valid-token' },
      payload: { fullName: 'Asha P.', gender: 'female' },
    });

    assert.equal(response.statusCode, 200);
    const body = response.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.message, 'Patient profile updated');
    assert.deepEqual(body.patient, sampleProfile);
    assert.deepEqual(updateProfile.mock.calls[0]?.arguments, [
      {
        firebaseUid: 'firebase-patient-uid',
        email: 'asha@example.com',
        phoneNumber: '+919876543210',
      },
      { fullName: 'Asha P.', gender: 'female' },
    ]);
  });

  it('rejects empty, invalid or identity-bearing PATCH bodies', async () => {
    const { app, updateProfile } = create();

    for (const payload of [
      {},
      { fullName: '' },
      { gender: 'unknown' },
      { dateOfBirth: '1990/05/15' },
      { firebaseUid: 'attacker-uid' },
      { email: 'attacker@example.com' },
      { phoneNumber: '+910000000000' },
      { fullName: 'Asha P.', unknownField: true },
    ]) {
      const response = await app.inject({
        method: 'PATCH',
        url: '/patients/me',
        headers: { authorization: 'Bearer valid-token' },
        payload,
      });

      assert.equal(response.statusCode, 400, `expected 400 for ${JSON.stringify(payload)}`);
    }

    assert.equal(updateProfile.mock.callCount(), 0);
  });

  it('returns 404 when updating a missing profile', async () => {
    const { app } = create({
      updateProfile: async () => {
        throw new PatientProfileNotFoundError();
      },
    });

    const response = await app.inject({
      method: 'PATCH',
      url: '/patients/me',
      headers: { authorization: 'Bearer valid-token' },
      payload: { fullName: 'Asha P.' },
    });

    assert.equal(response.statusCode, 404);
    assert.deepEqual(response.json(), {
      status: 'error',
      message: 'Patient profile not found',
    });
  });
});
