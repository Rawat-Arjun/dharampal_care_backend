import assert from 'node:assert/strict';
import { after, describe, it, mock } from 'node:test';
import { buildApp } from '../src/app.js';
import type { TokenVerifier, VerifiedToken } from '../src/middleware/auth.js';
import type { DoctorService } from '../src/modules/doctors/doctor.service.js';
import {
  DoctorNotFoundError,
  DoctorValidationError,
  DuplicateDoctorError,
  type CreateDoctorInput,
  type Doctor,
  type UpdateDoctorInput,
} from '../src/modules/doctors/doctor.types.js';
import { createMockAppointmentService, createMockPatientService, createMockQueueService } from './helpers.js';

const STAFF_UID = 'firebase-staff-uid';
const PATIENT_UID = 'firebase-patient-uid';
const DOCTOR_ID = '64b7f0c2a1b2c3d4e5f60718';

const staffToken: VerifiedToken = { uid: STAFF_UID, email: 'staff@example.com' };
const patientToken: VerifiedToken = { uid: PATIENT_UID, email: 'patient@example.com' };

const sampleDoctor: Doctor = {
  id: DOCTOR_ID,
  fullName: 'Dr. Ramesh Kumar',
  specialization: 'Cardiology',
  consultationDurationMinutes: 20,
  availabilityStatus: 'active',
  createdAt: '2026-12-27T10:00:00.000Z',
  updatedAt: '2026-12-27T10:00:00.000Z',
};

type DoctorHandlers = {
  listActiveDoctors: DoctorService['listActiveDoctors'];
  getDoctorById: DoctorService['getDoctorById'];
  createDoctor: DoctorService['createDoctor'];
  updateDoctor: DoctorService['updateDoctor'];
};

function setup(options: { staffUids?: ReadonlySet<string>; overrides?: Partial<DoctorHandlers> } = {}) {
  const overrides = options.overrides ?? {};
  const listActiveDoctors = mock.fn(
    overrides.listActiveDoctors ??
      (async (): Promise<Doctor[]> => [sampleDoctor]),
  );
  const getDoctorById = mock.fn(
    overrides.getDoctorById ??
      (async (_id: string): Promise<Doctor> => sampleDoctor),
  );
  const createDoctor = mock.fn(
    overrides.createDoctor ??
      (async (_input: CreateDoctorInput): Promise<Doctor> => sampleDoctor),
  );
  const updateDoctor = mock.fn(
    overrides.updateDoctor ??
      (async (_id: string, _input: UpdateDoctorInput): Promise<Doctor> => sampleDoctor),
  );
  const doctors: DoctorService = {
    listActiveDoctors,
    getDoctorById,
    createDoctor,
    updateDoctor,
  };

  const verifyIdToken = mock.fn(async (token: string): Promise<VerifiedToken> => {
    if (token === 'staff-token') return staffToken;
    if (token === 'patient-token') return patientToken;
    throw new Error('Invalid or expired token');
  });
  const auth: TokenVerifier = { verifyIdToken };

  const app = buildApp({
    database: { ping: async () => undefined },
    auth,
    patients: createMockPatientService(),
    doctors,
    appointments: createMockAppointmentService(),
    queue: createMockQueueService(),
    staffUids: options.staffUids ?? new Set([STAFF_UID]),
  });

  return { app, listActiveDoctors, getDoctorById, createDoctor, updateDoctor };
}

const validCreateBody = {
  fullName: 'Dr. Ramesh Kumar',
  specialization: 'Cardiology',
  consultationDurationMinutes: 20,
};

describe('doctor routes', () => {
  const apps: ReturnType<typeof setup>['app'][] = [];

  function create(options?: Parameters<typeof setup>[0]) {
    const context = setup(options);
    apps.push(context.app);
    return context;
  }

  after(async () => {
    await Promise.all(apps.map((app) => app.close()));
  });

  it('requires Firebase authentication for every doctor endpoint', async () => {
    const { app, listActiveDoctors, getDoctorById, createDoctor, updateDoctor } = create();

    const requests = [
      { method: 'GET' as const, url: '/doctors' },
      { method: 'GET' as const, url: `/doctors/${DOCTOR_ID}` },
      { method: 'POST' as const, url: '/doctors', payload: validCreateBody },
      { method: 'PATCH' as const, url: `/doctors/${DOCTOR_ID}`, payload: { fullName: 'Dr. New' } },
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

    assert.equal(listActiveDoctors.mock.callCount(), 0);
    assert.equal(getDoctorById.mock.callCount(), 0);
    assert.equal(createDoctor.mock.callCount(), 0);
    assert.equal(updateDoctor.mock.callCount(), 0);
  });

  it('allows patients to list active doctors', async () => {
    const { app, listActiveDoctors } = create();

    const response = await app.inject({
      method: 'GET',
      url: '/doctors',
      headers: { authorization: 'Bearer patient-token' },
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { status: 'ok', doctors: [sampleDoctor] });
    assert.equal(listActiveDoctors.mock.callCount(), 1);
  });

  it('allows patients to fetch doctor details by id', async () => {
    const { app, getDoctorById } = create();

    const response = await app.inject({
      method: 'GET',
      url: `/doctors/${DOCTOR_ID}`,
      headers: { authorization: 'Bearer patient-token' },
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { status: 'ok', doctor: sampleDoctor });
    assert.deepEqual(getDoctorById.mock.calls[0]?.arguments, [DOCTOR_ID]);
  });

  it('rejects invalid doctor ids and returns 404 for missing doctors', async () => {
    const { app, getDoctorById } = create({
      overrides: {
        getDoctorById: async (id) => {
          if (id === '64b7f0c2a1b2c3d4e5f60799') throw new DoctorNotFoundError();
          return sampleDoctor;
        },
      },
    });

    for (const id of ['not-an-id', '123', '64b7f0c2a1b2c3d4e5f6071g']) {
      const response = await app.inject({
        method: 'GET',
        url: `/doctors/${id}`,
        headers: { authorization: 'Bearer patient-token' },
      });
      assert.equal(response.statusCode, 400, `expected 400 for id "${id}"`);
      assert.equal(response.json().status, 'error');
    }

    const missing = await app.inject({
      method: 'GET',
      url: '/doctors/64b7f0c2a1b2c3d4e5f60799',
      headers: { authorization: 'Bearer patient-token' },
    });
    assert.equal(missing.statusCode, 404);
    assert.deepEqual(missing.json(), { status: 'error', message: 'Doctor not found' });

    assert.equal(getDoctorById.mock.callCount(), 1);
  });

  it('forbids non-staff users from creating or updating doctors even if they send roles', async () => {
    const { app, createDoctor, updateDoctor } = create();

    const createResponse = await app.inject({
      method: 'POST',
      url: '/doctors',
      headers: {
        authorization: 'Bearer patient-token',
        'x-role': 'staff',
        'x-user-role': 'admin',
      },
      payload: { ...validCreateBody, role: 'staff' },
    });
    assert.equal(createResponse.statusCode, 403);
    assert.deepEqual(createResponse.json(), {
      status: 'error',
      message: 'Forbidden: staff access required',
    });

    const updateResponse = await app.inject({
      method: 'PATCH',
      url: `/doctors/${DOCTOR_ID}`,
      headers: {
        authorization: 'Bearer patient-token',
        'x-role': 'staff',
      },
      payload: { fullName: 'Dr. Unauthorized' },
    });
    assert.equal(updateResponse.statusCode, 403);
    assert.deepEqual(updateResponse.json(), {
      status: 'error',
      message: 'Forbidden: staff access required',
    });

    assert.equal(createDoctor.mock.callCount(), 0);
    assert.equal(updateDoctor.mock.callCount(), 0);
  });

  it('forbids staff-only writes when no staff UIDs are configured', async () => {
    const { app, createDoctor, updateDoctor } = create({ staffUids: new Set() });

    const createResponse = await app.inject({
      method: 'POST',
      url: '/doctors',
      headers: { authorization: 'Bearer staff-token' },
      payload: validCreateBody,
    });
    assert.equal(createResponse.statusCode, 403);

    const updateResponse = await app.inject({
      method: 'PATCH',
      url: `/doctors/${DOCTOR_ID}`,
      headers: { authorization: 'Bearer staff-token' },
      payload: { consultationDurationMinutes: 30 },
    });
    assert.equal(updateResponse.statusCode, 403);

    assert.equal(createDoctor.mock.callCount(), 0);
    assert.equal(updateDoctor.mock.callCount(), 0);
  });

  it('allows staff to create doctors', async () => {
    let capturedInput: CreateDoctorInput | undefined;
    const { app, createDoctor } = create({
      overrides: {
        createDoctor: async (input) => {
          capturedInput = input;
          return sampleDoctor;
        },
      },
    });

    const response = await app.inject({
      method: 'POST',
      url: '/doctors',
      headers: { authorization: 'Bearer staff-token' },
      payload: validCreateBody,
    });

    assert.equal(response.statusCode, 201);
    const body = response.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.message, 'Doctor created');
    assert.deepEqual(body.doctor, sampleDoctor);
    assert.deepEqual(capturedInput, validCreateBody);
    assert.deepEqual(createDoctor.mock.calls[0]?.arguments, [validCreateBody]);
  });

  it('allows staff to update doctors', async () => {
    const { app, updateDoctor } = create();

    const response = await app.inject({
      method: 'PATCH',
      url: `/doctors/${DOCTOR_ID}`,
      headers: { authorization: 'Bearer staff-token' },
      payload: { availabilityStatus: 'inactive', consultationDurationMinutes: 30 },
    });

    assert.equal(response.statusCode, 200);
    const body = response.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.message, 'Doctor updated');
    assert.deepEqual(body.doctor, sampleDoctor);
    assert.deepEqual(updateDoctor.mock.calls[0]?.arguments, [
      DOCTOR_ID,
      { availabilityStatus: 'inactive', consultationDurationMinutes: 30 },
    ]);
  });

  it('rejects client-supplied identity or role fields on staff writes', async () => {
    const { app, createDoctor, updateDoctor } = create();

    for (const payload of [
      { ...validCreateBody, firebaseUid: 'attacker' },
      { ...validCreateBody, role: 'admin' },
      { ...validCreateBody, isStaff: true },
      { ...validCreateBody, unknownField: true },
    ]) {
      const response = await app.inject({
        method: 'POST',
        url: '/doctors',
        headers: { authorization: 'Bearer staff-token' },
        payload,
      });
      assert.equal(response.statusCode, 400, `expected 400 for ${JSON.stringify(payload)}`);
      assert.equal(response.json().status, 'error');
    }

    for (const payload of [
      { fullName: 'Dr. Updated', role: 'admin' },
      { availabilityStatus: 'active', isStaff: false },
      {},
    ]) {
      const response = await app.inject({
        method: 'PATCH',
        url: `/doctors/${DOCTOR_ID}`,
        headers: { authorization: 'Bearer staff-token' },
        payload,
      });
      assert.equal(response.statusCode, 400, `expected 400 for ${JSON.stringify(payload)}`);
    }

    assert.equal(createDoctor.mock.callCount(), 0);
    assert.equal(updateDoctor.mock.callCount(), 0);
  });

  it('validates create and update input before calling the service', async () => {
    const { app, createDoctor, updateDoctor } = create();

    const invalidCreateBodies = [
      { specialization: 'Cardiology', consultationDurationMinutes: 20 },
      { fullName: 'Dr. Ramesh Kumar', consultationDurationMinutes: 20 },
      { fullName: 'Dr. Ramesh Kumar', specialization: 'Cardiology' },
      { ...validCreateBody, fullName: 'A' },
      { ...validCreateBody, fullName: '   ' },
      { ...validCreateBody, specialization: 'x' },
      { ...validCreateBody, specialization: '  ' },
      { ...validCreateBody, consultationDurationMinutes: 4 },
      { ...validCreateBody, consultationDurationMinutes: 241 },
      { ...validCreateBody, consultationDurationMinutes: 20.5 },
      { ...validCreateBody, availabilityStatus: 'on_leave' },
    ];

    for (const payload of invalidCreateBodies) {
      const response = await app.inject({
        method: 'POST',
        url: '/doctors',
        headers: { authorization: 'Bearer staff-token' },
        payload,
      });
      assert.equal(response.statusCode, 400, `expected 400 for ${JSON.stringify(payload)}`);
      assert.equal(response.json().status, 'error');
    }

    const invalidUpdateCases = [
      { url: `/doctors/${DOCTOR_ID}`, payload: { fullName: 'A' } },
      { url: `/doctors/${DOCTOR_ID}`, payload: { specialization: ' ' } },
      { url: `/doctors/${DOCTOR_ID}`, payload: { consultationDurationMinutes: 0 } },
      { url: `/doctors/${DOCTOR_ID}`, payload: { consultationDurationMinutes: 1000 } },
      { url: `/doctors/${DOCTOR_ID}`, payload: { availabilityStatus: 'busy' } },
      { url: '/doctors/invalid-id', payload: { fullName: 'Dr. Updated' } },
    ];

    for (const { url, payload } of invalidUpdateCases) {
      const response = await app.inject({
        method: 'PATCH',
        url,
        headers: { authorization: 'Bearer staff-token' },
        payload,
      });
      assert.equal(response.statusCode, 400, `expected 400 for ${url} ${JSON.stringify(payload)}`);
      assert.equal(response.json().status, 'error');
    }

    assert.equal(createDoctor.mock.callCount(), 0);
    assert.equal(updateDoctor.mock.callCount(), 0);
  });

  it('returns 409 for duplicate doctors and 404 for missing doctors', async () => {
    const { app } = create({
      overrides: {
        createDoctor: async () => {
          throw new DuplicateDoctorError();
        },
        updateDoctor: async () => {
          throw new DuplicateDoctorError();
        },
      },
    });

    const duplicateCreate = await app.inject({
      method: 'POST',
      url: '/doctors',
      headers: { authorization: 'Bearer staff-token' },
      payload: validCreateBody,
    });
    assert.equal(duplicateCreate.statusCode, 409);
    assert.deepEqual(duplicateCreate.json(), {
      status: 'error',
      message: 'A doctor with this name and specialization already exists',
    });

    const duplicateUpdate = await app.inject({
      method: 'PATCH',
      url: `/doctors/${DOCTOR_ID}`,
      headers: { authorization: 'Bearer staff-token' },
      payload: { fullName: 'Dr. Existing' },
    });
    assert.equal(duplicateUpdate.statusCode, 409);

    const missingUpdate = create({
      overrides: {
        updateDoctor: async () => {
          throw new DoctorNotFoundError();
        },
      },
    });
    const updateResponse = await missingUpdate.app.inject({
      method: 'PATCH',
      url: `/doctors/${DOCTOR_ID}`,
      headers: { authorization: 'Bearer staff-token' },
      payload: { fullName: 'Dr. Missing' },
    });
    assert.equal(updateResponse.statusCode, 404);
    assert.deepEqual(updateResponse.json(), { status: 'error', message: 'Doctor not found' });
  });

  it('returns 400 for service-level validation errors', async () => {
    const { app } = create({
      overrides: {
        createDoctor: async () => {
          throw new DoctorValidationError('consultationDurationMinutes must be an integer between 5 and 240.');
        },
      },
    });

    const response = await app.inject({
      method: 'POST',
      url: '/doctors',
      headers: { authorization: 'Bearer staff-token' },
      payload: validCreateBody,
    });

    assert.equal(response.statusCode, 400);
    assert.deepEqual(response.json(), {
      status: 'error',
      message: 'consultationDurationMinutes must be an integer between 5 and 240.',
    });
  });
});
