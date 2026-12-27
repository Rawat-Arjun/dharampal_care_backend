import assert from 'node:assert/strict';
import { after, describe, it, mock } from 'node:test';
import { buildApp } from '../src/app.js';
import type { TokenVerifier, VerifiedToken } from '../src/middleware/auth.js';
import type { AppointmentService } from '../src/modules/appointments/appointment.service.js';
import {
  AppointmentConflictError,
  AppointmentForbiddenError,
  AppointmentNotFoundError,
  AppointmentValidationError,
  type Appointment,
  type CreateAppointmentInput,
  type StaffAppointmentStatus,
} from '../src/modules/appointments/appointment.types.js';
import { DoctorNotFoundError } from '../src/modules/doctors/doctor.types.js';
import { PatientProfileNotFoundError } from '../src/modules/patients/patient.types.js';
import { createMockDoctorService, createMockPatientService, createMockQueueService } from './helpers.js';

const STAFF_UID = 'firebase-staff-uid';
const PATIENT_UID = 'firebase-patient-uid';
const OTHER_PATIENT_UID = 'firebase-other-patient-uid';
const PATIENT_ID = '64b7f0c2a1b2c3d4e5f60718';
const OTHER_PATIENT_ID = '64b7f0c2a1b2c3d4e5f60799';
const DOCTOR_ID = '64b7f0c2a1b2c3d4e5f60719';
const APPOINTMENT_ID = '64b7f0c2a1b2c3d4e5f60720';

const staffToken: VerifiedToken = { uid: STAFF_UID, email: 'staff@example.com' };
const patientToken: VerifiedToken = { uid: PATIENT_UID, email: 'patient@example.com' };
const otherPatientToken: VerifiedToken = { uid: OTHER_PATIENT_UID, email: 'other@example.com' };

const sampleAppointment: Appointment = {
  id: APPOINTMENT_ID,
  patientId: PATIENT_ID,
  doctorId: DOCTOR_ID,
  scheduledAt: '2026-12-28T10:00:00.000Z',
  durationMinutes: 30,
  status: 'booked',
  createdAt: '2026-12-27T09:30:00.000Z',
  updatedAt: '2026-12-27T09:30:00.000Z',
};

type AppointmentHandlers = {
  bookAppointment: AppointmentService['bookAppointment'];
  listMyAppointments: AppointmentService['listMyAppointments'];
  getMyAppointment: AppointmentService['getMyAppointment'];
  cancelMyAppointment: AppointmentService['cancelMyAppointment'];
  listAllAppointments: AppointmentService['listAllAppointments'];
  updateAppointmentStatus: AppointmentService['updateAppointmentStatus'];
};

function setup(options: { staffUids?: ReadonlySet<string>; overrides?: Partial<AppointmentHandlers> } = {}) {
  const overrides = options.overrides ?? {};
  const bookAppointment = mock.fn(
    overrides.bookAppointment ??
      (async (_firebaseUid: string, _input: CreateAppointmentInput): Promise<Appointment> =>
        sampleAppointment),
  );
  const listMyAppointments = mock.fn(
    overrides.listMyAppointments ??
      (async (_firebaseUid: string): Promise<Appointment[]> => [sampleAppointment]),
  );
  const getMyAppointment = mock.fn(
    overrides.getMyAppointment ??
      (async (_firebaseUid: string, _appointmentId: string): Promise<Appointment> =>
        sampleAppointment),
  );
  const cancelMyAppointment = mock.fn(
    overrides.cancelMyAppointment ??
      (async (_firebaseUid: string, _appointmentId: string): Promise<Appointment> => ({
        ...sampleAppointment,
        status: 'cancelled',
        updatedAt: '2026-12-27T11:00:00.000Z',
      })),
  );
  const listAllAppointments = mock.fn(
    overrides.listAllAppointments ??
      (async (): Promise<Appointment[]> => [sampleAppointment]),
  );
  const updateAppointmentStatus = mock.fn(
    overrides.updateAppointmentStatus ??
      (async (_appointmentId: string, status: StaffAppointmentStatus): Promise<Appointment> => ({
        ...sampleAppointment,
        status,
        updatedAt: '2026-12-27T11:00:00.000Z',
      })),
  );

  const appointments: AppointmentService = {
    bookAppointment,
    listMyAppointments,
    getMyAppointment,
    cancelMyAppointment,
    listAllAppointments,
    updateAppointmentStatus,
  };

  const verifyIdToken = mock.fn(async (token: string): Promise<VerifiedToken> => {
    if (token === 'staff-token') return staffToken;
    if (token === 'patient-token') return patientToken;
    if (token === 'other-patient-token') return otherPatientToken;
    throw new Error('Invalid or expired token');
  });
  const auth: TokenVerifier = { verifyIdToken };

  const app = buildApp({
    database: { ping: async () => undefined },
    auth,
    patients: createMockPatientService(),
    doctors: createMockDoctorService(),
    appointments,
    queue: createMockQueueService(),
    staffUids: options.staffUids ?? new Set([STAFF_UID]),
  });

  return {
    app,
    bookAppointment,
    listMyAppointments,
    getMyAppointment,
    cancelMyAppointment,
    listAllAppointments,
    updateAppointmentStatus,
  };
}

const validCreateBody = {
  doctorId: DOCTOR_ID,
  scheduledAt: '2026-12-28T15:30:00+05:30',
};

describe('appointment routes', () => {
  const apps: ReturnType<typeof setup>['app'][] = [];

  function create(options?: Parameters<typeof setup>[0]) {
    const context = setup(options);
    apps.push(context.app);
    return context;
  }

  after(async () => {
    await Promise.all(apps.map((app) => app.close()));
  });

  it('requires Firebase authentication for every appointment endpoint', async () => {
    const {
      app,
      bookAppointment,
      listMyAppointments,
      getMyAppointment,
      cancelMyAppointment,
      listAllAppointments,
      updateAppointmentStatus,
    } = create();

    const requests = [
      { method: 'POST' as const, url: '/appointments', payload: validCreateBody },
      { method: 'GET' as const, url: '/appointments/me' },
      { method: 'GET' as const, url: `/appointments/${APPOINTMENT_ID}` },
      { method: 'PATCH' as const, url: `/appointments/${APPOINTMENT_ID}/cancel` },
      { method: 'GET' as const, url: '/appointments' },
      {
        method: 'PATCH' as const,
        url: `/appointments/${APPOINTMENT_ID}/status`,
        payload: { status: 'completed' },
      },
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

    assert.equal(bookAppointment.mock.callCount(), 0);
    assert.equal(listMyAppointments.mock.callCount(), 0);
    assert.equal(getMyAppointment.mock.callCount(), 0);
    assert.equal(cancelMyAppointment.mock.callCount(), 0);
    assert.equal(listAllAppointments.mock.callCount(), 0);
    assert.equal(updateAppointmentStatus.mock.callCount(), 0);
  });

  it('books an appointment for the authenticated patient only', async () => {
    const { app, bookAppointment } = create();

    const response = await app.inject({
      method: 'POST',
      url: '/appointments',
      headers: { authorization: 'Bearer patient-token' },
      payload: validCreateBody,
    });

    assert.equal(response.statusCode, 201);
    assert.deepEqual(response.json(), {
      status: 'ok',
      message: 'Appointment booked',
      appointment: sampleAppointment,
    });
    assert.deepEqual(bookAppointment.mock.calls[0]?.arguments, [PATIENT_UID, validCreateBody]);
  });

  it('rejects ownership, status and duration fields in the booking body', async () => {
    const { app, bookAppointment } = create();

    for (const payload of [
      { ...validCreateBody, patientId: OTHER_PATIENT_ID },
      { ...validCreateBody, status: 'completed' },
      { ...validCreateBody, durationMinutes: 60 },
      { ...validCreateBody, firebaseUid: OTHER_PATIENT_UID },
      { ...validCreateBody, id: APPOINTMENT_ID },
      { ...validCreateBody, unknownField: true },
    ]) {
      const response = await app.inject({
        method: 'POST',
        url: '/appointments',
        headers: { authorization: 'Bearer patient-token' },
        payload,
      });
      assert.equal(response.statusCode, 400, `expected 400 for ${JSON.stringify(payload)}`);
      assert.equal(response.json().status, 'error');
    }

    assert.equal(bookAppointment.mock.callCount(), 0);
  });

  it('validates booking bodies before calling the service', async () => {
    const { app, bookAppointment } = create();

    for (const payload of [
      { scheduledAt: '2026-12-28T10:00:00Z' },
      { doctorId: DOCTOR_ID },
      { doctorId: 'not-an-id', scheduledAt: '2026-12-28T10:00:00Z' },
      { doctorId: DOCTOR_ID, scheduledAt: '2026-12-28' },
      { doctorId: DOCTOR_ID, scheduledAt: '2026-12-28T10:00:00' },
      { doctorId: DOCTOR_ID, scheduledAt: 'not-a-date' },
      { doctorId: DOCTOR_ID, scheduledAt: 12345 },
    ]) {
      const response = await app.inject({
        method: 'POST',
        url: '/appointments',
        headers: { authorization: 'Bearer patient-token' },
        payload,
      });
      assert.equal(response.statusCode, 400, `expected 400 for ${JSON.stringify(payload)}`);
    }

    assert.equal(bookAppointment.mock.callCount(), 0);
  });

  it('maps booking service errors to HTTP responses', async () => {
    const cases: Array<[Error, number, string]> = [
      [new AppointmentValidationError('scheduledAt must be in the future.'), 400, 'scheduledAt must be in the future.'],
      [new PatientProfileNotFoundError(), 404, 'Patient profile not found'],
      [new DoctorNotFoundError(), 404, 'Doctor not found'],
      [new AppointmentConflictError('Doctor is not available for booking.'), 409, 'Doctor is not available for booking.'],
      [new AppointmentConflictError('The selected time slot is not available for this doctor.'), 409, 'The selected time slot is not available for this doctor.'],
    ];

    for (const [error, statusCode, message] of cases) {
      const { app } = create({
        overrides: {
          bookAppointment: async () => {
            throw error;
          },
        },
      });

      const response = await app.inject({
        method: 'POST',
        url: '/appointments',
        headers: { authorization: 'Bearer patient-token' },
        payload: validCreateBody,
      });
      assert.equal(response.statusCode, statusCode, error.message);
      assert.deepEqual(response.json(), { status: 'error', message });
    }
  });

  it('lists the authenticated patient appointments', async () => {
    const { app, listMyAppointments } = create();

    const response = await app.inject({
      method: 'GET',
      url: '/appointments/me',
      headers: { authorization: 'Bearer patient-token' },
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { status: 'ok', appointments: [sampleAppointment] });
    assert.deepEqual(listMyAppointments.mock.calls[0]?.arguments, [PATIENT_UID]);
  });

  it('returns 404 when the patient has no profile', async () => {
    const { app } = create({
      overrides: {
        listMyAppointments: async () => {
          throw new PatientProfileNotFoundError();
        },
      },
    });

    const response = await app.inject({
      method: 'GET',
      url: '/appointments/me',
      headers: { authorization: 'Bearer patient-token' },
    });

    assert.equal(response.statusCode, 404);
    assert.deepEqual(response.json(), { status: 'error', message: 'Patient profile not found' });
  });

  it('gets an owned appointment and returns 403 for other patients', async () => {
    const { app, getMyAppointment } = create();

    const own = await app.inject({
      method: 'GET',
      url: `/appointments/${APPOINTMENT_ID}`,
      headers: { authorization: 'Bearer patient-token' },
    });
    assert.equal(own.statusCode, 200);
    assert.deepEqual(own.json(), { status: 'ok', appointment: sampleAppointment });
    assert.deepEqual(getMyAppointment.mock.calls[0]?.arguments, [PATIENT_UID, APPOINTMENT_ID]);

    const other = create({
      overrides: {
        getMyAppointment: async () => {
          throw new AppointmentForbiddenError();
        },
      },
    });
    const forbidden = await other.app.inject({
      method: 'GET',
      url: `/appointments/${APPOINTMENT_ID}`,
      headers: { authorization: 'Bearer other-patient-token' },
    });
    assert.equal(forbidden.statusCode, 403);
    assert.deepEqual(forbidden.json(), {
      status: 'error',
      message: 'You do not have access to this appointment',
    });
  });

  it('validates appointment ids and maps missing appointments to 404', async () => {
    const { app, getMyAppointment } = create();

    for (const url of ['/appointments/not-an-id', '/appointments/123']) {
      const response = await app.inject({
        method: 'GET',
        url,
        headers: { authorization: 'Bearer patient-token' },
      });
      assert.equal(response.statusCode, 400);
    }

    const missing = create({
      overrides: {
        getMyAppointment: async () => {
          throw new AppointmentNotFoundError();
        },
      },
    });
    const response = await missing.app.inject({
      method: 'GET',
      url: `/appointments/${APPOINTMENT_ID}`,
      headers: { authorization: 'Bearer patient-token' },
    });
    assert.equal(response.statusCode, 404);
    assert.deepEqual(response.json(), { status: 'error', message: 'Appointment not found' });
    assert.equal(getMyAppointment.mock.callCount(), 0);
  });

  it('cancels an owned booked appointment and ignores body attempts to change status or owner', async () => {
    const { app, cancelMyAppointment } = create();

    const response = await app.inject({
      method: 'PATCH',
      url: `/appointments/${APPOINTMENT_ID}/cancel`,
      headers: { authorization: 'Bearer patient-token' },
      payload: { status: 'completed', patientId: OTHER_PATIENT_ID },
    });

    assert.equal(response.statusCode, 200);
    const body = response.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.message, 'Appointment cancelled');
    assert.equal(body.appointment.status, 'cancelled');
    assert.deepEqual(cancelMyAppointment.mock.calls[0]?.arguments, [PATIENT_UID, APPOINTMENT_ID]);
  });

  it('maps cancellation errors and validates appointment ids', async () => {
    for (const [error, statusCode] of [
      [new AppointmentValidationError('Invalid appointmentId.'), 400],
      [new AppointmentNotFoundError(), 404],
      [new AppointmentForbiddenError(), 403],
      [new AppointmentConflictError('Only booked appointments can be cancelled.'), 409],
    ] as const) {
      const { app } = create({
        overrides: {
          cancelMyAppointment: async () => {
            throw error;
          },
        },
      });

      const response = await app.inject({
        method: 'PATCH',
        url: `/appointments/${APPOINTMENT_ID}/cancel`,
        headers: { authorization: 'Bearer patient-token' },
      });
      assert.equal(response.statusCode, statusCode, error.message);
      assert.equal(response.json().status, 'error');
    }

    const invalidId = create();
    const response = await invalidId.app.inject({
      method: 'PATCH',
      url: '/appointments/bad-id/cancel',
      headers: { authorization: 'Bearer patient-token' },
    });
    assert.equal(response.statusCode, 400);
    assert.equal(invalidId.cancelMyAppointment.mock.callCount(), 0);
  });

  it('forbids patients from staff appointment APIs even with spoofed roles', async () => {
    const { app, listAllAppointments, updateAppointmentStatus } = create();

    const list = await app.inject({
      method: 'GET',
      url: '/appointments',
      headers: {
        authorization: 'Bearer patient-token',
        'x-role': 'staff',
      },
    });
    assert.equal(list.statusCode, 403);
    assert.deepEqual(list.json(), { status: 'error', message: 'Forbidden: staff access required' });

    const update = await app.inject({
      method: 'PATCH',
      url: `/appointments/${APPOINTMENT_ID}/status`,
      headers: {
        authorization: 'Bearer patient-token',
        'x-role': 'staff',
      },
      payload: { status: 'completed', role: 'staff' },
    });
    assert.equal(update.statusCode, 403);

    assert.equal(listAllAppointments.mock.callCount(), 0);
    assert.equal(updateAppointmentStatus.mock.callCount(), 0);
  });

  it('forbids staff APIs when no staff UIDs are configured', async () => {
    const { app, listAllAppointments, updateAppointmentStatus } = create({
      staffUids: new Set(),
    });

    const list = await app.inject({
      method: 'GET',
      url: '/appointments',
      headers: { authorization: 'Bearer staff-token' },
    });
    assert.equal(list.statusCode, 403);

    const update = await app.inject({
      method: 'PATCH',
      url: `/appointments/${APPOINTMENT_ID}/status`,
      headers: { authorization: 'Bearer staff-token' },
      payload: { status: 'completed' },
    });
    assert.equal(update.statusCode, 403);

    assert.equal(listAllAppointments.mock.callCount(), 0);
    assert.equal(updateAppointmentStatus.mock.callCount(), 0);
  });

  it('lets staff list all appointments', async () => {
    const { app, listAllAppointments } = create();

    const response = await app.inject({
      method: 'GET',
      url: '/appointments',
      headers: { authorization: 'Bearer staff-token' },
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { status: 'ok', appointments: [sampleAppointment] });
    assert.equal(listAllAppointments.mock.callCount(), 1);
  });

  it('lets staff mark appointments completed or cancelled', async () => {
    for (const status of ['completed', 'cancelled'] as const) {
      const { app, updateAppointmentStatus } = create();

      const response = await app.inject({
        method: 'PATCH',
        url: `/appointments/${APPOINTMENT_ID}/status`,
        headers: { authorization: 'Bearer staff-token' },
        payload: { status },
      });

      assert.equal(response.statusCode, 200);
      const body = response.json();
      assert.equal(body.status, 'ok');
      assert.equal(body.message, 'Appointment status updated');
      assert.equal(body.appointment.status, status);
      assert.deepEqual(updateAppointmentStatus.mock.calls[0]?.arguments, [APPOINTMENT_ID, status]);
    }
  });

  it('validates staff status body and id, and maps conflicts and missing appointments', async () => {
    const { app, updateAppointmentStatus } = create();

    for (const payload of [
      {},
      { status: 'booked' },
      { status: 'active' },
      { status: 'completed', patientId: OTHER_PATIENT_ID },
      { status: 'completed', doctorId: DOCTOR_ID },
      { status: 'completed', role: 'staff' },
    ]) {
      const response = await app.inject({
        method: 'PATCH',
        url: `/appointments/${APPOINTMENT_ID}/status`,
        headers: { authorization: 'Bearer staff-token' },
        payload,
      });
      assert.equal(response.statusCode, 400, `expected 400 for ${JSON.stringify(payload)}`);
      assert.equal(response.json().status, 'error');
    }

    const invalidId = await app.inject({
      method: 'PATCH',
      url: '/appointments/bad-id/status',
      headers: { authorization: 'Bearer staff-token' },
      payload: { status: 'completed' },
    });
    assert.equal(invalidId.statusCode, 400);
    assert.equal(updateAppointmentStatus.mock.callCount(), 0);

    for (const [error, statusCode, message] of [
      [new AppointmentNotFoundError(), 404, 'Appointment not found'],
      [new AppointmentConflictError('Only booked appointments can be marked as completed.'), 409, 'Only booked appointments can be marked as completed.'],
    ] as const) {
      const context = create({
        overrides: {
          updateAppointmentStatus: async () => {
            throw error;
          },
        },
      });

      const response = await context.app.inject({
        method: 'PATCH',
        url: `/appointments/${APPOINTMENT_ID}/status`,
        headers: { authorization: 'Bearer staff-token' },
        payload: { status: 'completed' },
      });
      assert.equal(response.statusCode, statusCode);
      assert.deepEqual(response.json(), { status: 'error', message });
    }
  });
});
