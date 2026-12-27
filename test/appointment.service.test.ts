import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';
import { ObjectId } from 'mongodb';
import type {
  AppointmentDocument,
  AppointmentRepository,
  BookingCandidate,
  CreateBookingResult,
} from '../src/modules/appointments/appointment.repository.js';
import { AppointmentManagementService } from '../src/modules/appointments/appointment.service.js';
import {
  AppointmentConflictError,
  AppointmentForbiddenError,
  AppointmentNotFoundError,
  AppointmentValidationError,
  type AppointmentStatus,
} from '../src/modules/appointments/appointment.types.js';
import { DoctorNotFoundError } from '../src/modules/doctors/doctor.types.js';
import { PatientProfileNotFoundError, type PatientProfile } from '../src/modules/patients/patient.types.js';
import type { PatientService } from '../src/modules/patients/patient.service.js';
import { createMockPatientService } from './helpers.js';

const PATIENT_UID = 'firebase-patient-uid';
const PATIENT_ID = '64b7f0c2a1b2c3d4e5f60718';
const DOCTOR_ID = '64b7f0c2a1b2c3d4e5f60719';
const APPOINTMENT_ID = '64b7f0c2a1b2c3d4e5f60720';

const fixedNow = new Date('2026-12-27T10:00:00.000Z');
const scheduledAt = new Date('2026-12-28T10:00:00.000Z');

const patientProfile: PatientProfile = {
  id: PATIENT_ID,
  firebaseUid: PATIENT_UID,
  fullName: 'Asha Patient',
  dateOfBirth: '1990-05-15',
  gender: 'female',
  createdAt: '2026-12-27T09:00:00.000Z',
  updatedAt: '2026-12-27T09:00:00.000Z',
};

function storedAppointment(overrides: Partial<AppointmentDocument> = {}): AppointmentDocument {
  return {
    _id: new ObjectId(APPOINTMENT_ID),
    patientId: new ObjectId(PATIENT_ID),
    doctorId: new ObjectId(DOCTOR_ID),
    scheduledAt,
    durationMinutes: 30,
    status: 'booked',
    createdAt: new Date('2026-12-27T09:30:00.000Z'),
    updatedAt: new Date('2026-12-27T09:30:00.000Z'),
    ...overrides,
  };
}

function setup(options: { getProfile?: PatientService['getProfile'] } = {}) {
  const ensureIndexes = mock.fn(async (): Promise<void> => undefined);
  const createBooking = mock.fn(
    async (_candidate: BookingCandidate): Promise<CreateBookingResult> => ({
      outcome: 'created',
      appointment: storedAppointment(),
    }),
  );
  const findByPatientId = mock.fn(
    async (_patientId: ObjectId): Promise<AppointmentDocument[]> => [storedAppointment()],
  );
  const findAll = mock.fn(async (): Promise<AppointmentDocument[]> => [storedAppointment()]);
  const findById = mock.fn(
    async (_id: ObjectId): Promise<AppointmentDocument | null> => storedAppointment(),
  );
  const updateStatusIfBooked = mock.fn(
    async (_id: ObjectId, _status: AppointmentStatus): Promise<AppointmentDocument | null> =>
      storedAppointment({ status: 'cancelled' }),
  );

  const repository: AppointmentRepository = {
    ensureIndexes,
    createBooking,
    findByPatientId,
    findAll,
    findById,
    updateStatusIfBooked,
  };

  const getProfile = mock.fn(
    options.getProfile ?? (async (_firebaseUid: string): Promise<PatientProfile> => patientProfile),
  );
  const patients: PatientService = { ...createMockPatientService(), getProfile };
  const service = new AppointmentManagementService(repository, patients, () => fixedNow);

  return {
    service,
    createBooking,
    findByPatientId,
    findAll,
    findById,
    updateStatusIfBooked,
    getProfile,
  };
}

describe('AppointmentManagementService', () => {
  it('books an appointment using the patient profile and converts offset timestamps to UTC', async () => {
    const { service, createBooking, getProfile } = setup();

    const appointment = await service.bookAppointment(PATIENT_UID, {
      doctorId: DOCTOR_ID,
      scheduledAt: '2026-12-28T15:30:00+05:30',
    });

    assert.equal(getProfile.mock.callCount(), 1);
    assert.deepEqual(getProfile.mock.calls[0]?.arguments, [PATIENT_UID]);

    assert.equal(createBooking.mock.callCount(), 1);
    const candidate = createBooking.mock.calls[0]?.arguments[0];
    assert.ok(candidate?.patientId.equals(new ObjectId(PATIENT_ID)));
    assert.ok(candidate?.doctorId.equals(new ObjectId(DOCTOR_ID)));
    assert.equal(candidate?.scheduledAt.toISOString(), '2026-12-28T10:00:00.000Z');

    assert.deepEqual(appointment, {
      id: APPOINTMENT_ID,
      patientId: PATIENT_ID,
      doctorId: DOCTOR_ID,
      scheduledAt: '2026-12-28T10:00:00.000Z',
      durationMinutes: 30,
      status: 'booked',
      createdAt: '2026-12-27T09:30:00.000Z',
      updatedAt: '2026-12-27T09:30:00.000Z',
    });
  });

  it('accepts negative timezone offsets and fractional seconds', async () => {
    const { service, createBooking } = setup();

    await service.bookAppointment(PATIENT_UID, {
      doctorId: DOCTOR_ID,
      scheduledAt: '2026-12-28T04:30:00.250-05:30',
    });

    const candidate = createBooking.mock.calls[0]?.arguments[0];
    assert.equal(candidate?.scheduledAt.toISOString(), '2026-12-28T10:00:00.250Z');
  });

  it('rejects invalid doctor ids and invalid or non-future timestamps', async () => {
    const { service, createBooking, getProfile } = setup();

    const invalidInputs = [
      { doctorId: 'not-an-id', scheduledAt: '2026-12-28T10:00:00Z' },
      { doctorId: DOCTOR_ID, scheduledAt: '2026-12-28' },
      { doctorId: DOCTOR_ID, scheduledAt: '2026-12-28T10:00:00' },
      { doctorId: DOCTOR_ID, scheduledAt: '2026-12-28T10:00:00z' },
      { doctorId: DOCTOR_ID, scheduledAt: '2026-02-30T10:00:00Z' },
      { doctorId: DOCTOR_ID, scheduledAt: '2026-13-01T10:00:00Z' },
      { doctorId: DOCTOR_ID, scheduledAt: '2026-12-28T24:00:00Z' },
      { doctorId: DOCTOR_ID, scheduledAt: '2026-12-28T10:60:00Z' },
      { doctorId: DOCTOR_ID, scheduledAt: '2026-12-28T10:00:60Z' },
      { doctorId: DOCTOR_ID, scheduledAt: '2026-12-28T10:00:00+24:00' },
      { doctorId: DOCTOR_ID, scheduledAt: '2026-12-27T09:59:59Z' },
      { doctorId: DOCTOR_ID, scheduledAt: '2026-12-27T10:00:00Z' },
    ];

    for (const input of invalidInputs) {
      await assert.rejects(
        () => service.bookAppointment(PATIENT_UID, input),
        AppointmentValidationError,
        `expected validation error for ${JSON.stringify(input)}`,
      );
    }

    assert.equal(getProfile.mock.callCount(), 0);
    assert.equal(createBooking.mock.callCount(), 0);
  });

  it('requires a patient profile for booking', async () => {
    const { service, createBooking } = setup({
      getProfile: async () => {
        throw new PatientProfileNotFoundError();
      },
    });

    await assert.rejects(
      () =>
        service.bookAppointment(PATIENT_UID, {
          doctorId: DOCTOR_ID,
          scheduledAt: '2026-12-28T10:00:00Z',
        }),
      PatientProfileNotFoundError,
    );
    assert.equal(createBooking.mock.callCount(), 0);
  });

  it('maps booking repository outcomes to domain errors', async () => {
    for (const [outcome, expectedError] of [
      [{ outcome: 'doctor_not_found' }, DoctorNotFoundError],
      [{ outcome: 'doctor_inactive' }, AppointmentConflictError],
      [{ outcome: 'conflict' }, AppointmentConflictError],
    ] as const) {
      const { service, createBooking } = setup();
      createBooking.mock.mockImplementation(async () => outcome);

      await assert.rejects(
        () =>
          service.bookAppointment(PATIENT_UID, {
            doctorId: DOCTOR_ID,
            scheduledAt: '2026-12-28T10:00:00Z',
          }),
        expectedError,
      );
    }
  });

  it('accepts a timestamp immediately in the future and rejects one exactly at now', async () => {
    const { service, createBooking } = setup();

    await service.bookAppointment(PATIENT_UID, {
      doctorId: DOCTOR_ID,
      scheduledAt: '2026-12-27T10:00:00.001Z',
    });
    assert.equal(createBooking.mock.callCount(), 1);
    const candidate = createBooking.mock.calls[0]?.arguments[0];
    assert.equal(candidate?.scheduledAt.toISOString(), '2026-12-27T10:00:00.001Z');

    await assert.rejects(
      () =>
        service.bookAppointment(PATIENT_UID, {
          doctorId: DOCTOR_ID,
          scheduledAt: '2026-12-27T10:00:00.000Z',
        }),
      AppointmentValidationError,
    );
    assert.equal(createBooking.mock.callCount(), 1);
  });

  it('lists only the authenticated patient appointments', async () => {
    const { service, findByPatientId, getProfile } = setup();

    const result = await service.listMyAppointments(PATIENT_UID);

    assert.equal(getProfile.mock.callCount(), 1);
    assert.equal(findByPatientId.mock.callCount(), 1);
    const patientId = findByPatientId.mock.calls[0]?.arguments[0];
    assert.ok(patientId?.equals(new ObjectId(PATIENT_ID)));
    assert.equal(result.length, 1);
    assert.equal(result[0]?.id, APPOINTMENT_ID);
  });

  it('rejects missing patient profile when listing appointments', async () => {
    const { service, findByPatientId } = setup({
      getProfile: async () => {
        throw new PatientProfileNotFoundError();
      },
    });

    await assert.rejects(() => service.listMyAppointments(PATIENT_UID), PatientProfileNotFoundError);
    assert.equal(findByPatientId.mock.callCount(), 0);
  });

  it('gets an owned appointment and rejects invalid, missing or other patients appointments', async () => {
    const { service, findById } = setup();

    const appointment = await service.getMyAppointment(PATIENT_UID, APPOINTMENT_ID);
    assert.equal(appointment.id, APPOINTMENT_ID);

    await assert.rejects(() => service.getMyAppointment(PATIENT_UID, 'bad-id'), AppointmentValidationError);

    findById.mock.mockImplementationOnce(async () => null);
    await assert.rejects(
      () => service.getMyAppointment(PATIENT_UID, APPOINTMENT_ID),
      AppointmentNotFoundError,
    );

    findById.mock.mockImplementationOnce(async () =>
      storedAppointment({ patientId: new ObjectId('64b7f0c2a1b2c3d4e5f60799') }),
    );
    await assert.rejects(
      () => service.getMyAppointment(PATIENT_UID, APPOINTMENT_ID),
      AppointmentForbiddenError,
    );
  });

  it('cancels an owned booked appointment', async () => {
    const { service, findById, updateStatusIfBooked } = setup();
    findById.mock.mockImplementationOnce(async () => storedAppointment({ status: 'booked' }));
    updateStatusIfBooked.mock.mockImplementationOnce(async () =>
      storedAppointment({ status: 'cancelled', updatedAt: new Date('2026-12-27T11:00:00.000Z') }),
    );

    const result = await service.cancelMyAppointment(PATIENT_UID, APPOINTMENT_ID);

    assert.equal(updateStatusIfBooked.mock.callCount(), 1);
    const [id, status] = updateStatusIfBooked.mock.calls[0]?.arguments ?? [];
    assert.ok(id?.equals(new ObjectId(APPOINTMENT_ID)));
    assert.equal(status, 'cancelled');
    assert.equal(result.status, 'cancelled');
    assert.equal(result.updatedAt, '2026-12-27T11:00:00.000Z');
  });

  it('prevents cancelling cancelled, completed, missing or other patients appointments', async () => {
    for (const status of ['cancelled', 'completed'] as const) {
      const context = setup();
      context.findById.mock.mockImplementationOnce(async () => storedAppointment({ status }));
      await assert.rejects(
        () => context.service.cancelMyAppointment(PATIENT_UID, APPOINTMENT_ID),
        AppointmentConflictError,
      );
      assert.equal(context.updateStatusIfBooked.mock.callCount(), 0);
    }

    const missing = setup();
    missing.findById.mock.mockImplementationOnce(async () => null);
    await assert.rejects(
      () => missing.service.cancelMyAppointment(PATIENT_UID, APPOINTMENT_ID),
      AppointmentNotFoundError,
    );

    const other = setup();
    other.findById.mock.mockImplementationOnce(async () =>
      storedAppointment({ patientId: new ObjectId('64b7f0c2a1b2c3d4e5f60799') }),
    );
    await assert.rejects(
      () => other.service.cancelMyAppointment(PATIENT_UID, APPOINTMENT_ID),
      AppointmentForbiddenError,
    );
    assert.equal(other.updateStatusIfBooked.mock.callCount(), 0);

    const raced = setup();
    raced.updateStatusIfBooked.mock.mockImplementationOnce(async () => null);
    await assert.rejects(
      () => raced.service.cancelMyAppointment(PATIENT_UID, APPOINTMENT_ID),
      AppointmentConflictError,
    );
  });

  it('lists all appointments for staff', async () => {
    const { service, findAll } = setup();

    const result = await service.listAllAppointments();

    assert.equal(findAll.mock.callCount(), 1);
    assert.equal(result.length, 1);
    assert.equal(result[0]?.patientId, PATIENT_ID);
  });

  it('allows staff to mark booked appointments completed or cancelled', async () => {
    for (const target of ['completed', 'cancelled'] as const) {
      const { service, findById, updateStatusIfBooked } = setup();
      findById.mock.mockImplementationOnce(async () => storedAppointment({ status: 'booked' }));
      updateStatusIfBooked.mock.mockImplementationOnce(async () =>
        storedAppointment({ status: target }),
      );

      const result = await service.updateAppointmentStatus(APPOINTMENT_ID, target);

      const [id, status] = updateStatusIfBooked.mock.calls[0]?.arguments ?? [];
      assert.ok(id?.equals(new ObjectId(APPOINTMENT_ID)));
      assert.equal(status, target);
      assert.equal(result.status, target);
    }
  });

  it('validates staff status transitions and rejects invalid statuses', async () => {
    for (const status of ['booked', 'unknown'] as const) {
      const { service, findById, updateStatusIfBooked } = setup();
      await assert.rejects(
        () => service.updateAppointmentStatus(APPOINTMENT_ID, status as never),
        AppointmentValidationError,
      );
      assert.equal(findById.mock.callCount(), 0);
      assert.equal(updateStatusIfBooked.mock.callCount(), 0);
    }

    for (const current of ['cancelled', 'completed'] as const) {
      const context = setup();
      context.findById.mock.mockImplementationOnce(async () => storedAppointment({ status: current }));
      await assert.rejects(
        () => context.service.updateAppointmentStatus(APPOINTMENT_ID, 'cancelled'),
        AppointmentConflictError,
      );
      assert.equal(context.updateStatusIfBooked.mock.callCount(), 0);
    }

    const invalidId = setup();
    await assert.rejects(
      () => invalidId.service.updateAppointmentStatus('invalid-id', 'completed'),
      AppointmentValidationError,
    );

    const missing = setup();
    missing.findById.mock.mockImplementationOnce(async () => null);
    await assert.rejects(
      () => missing.service.updateAppointmentStatus(APPOINTMENT_ID, 'completed'),
      AppointmentNotFoundError,
    );

    const raced = setup();
    raced.updateStatusIfBooked.mock.mockImplementationOnce(async () => null);
    await assert.rejects(
      () => raced.service.updateAppointmentStatus(APPOINTMENT_ID, 'completed'),
      AppointmentConflictError,
    );
  });

  it('handles concurrent booking attempts safely with an atomic repository', async () => {
    let lock: Promise<void> = Promise.resolve();
    const appointments: AppointmentDocument[] = [];
    const repository: AppointmentRepository = {
      ensureIndexes: async () => undefined,
      createBooking: async (candidate) => {
        const previous = lock;
        let release!: () => void;
        lock = new Promise<void>((resolve) => {
          release = resolve;
        });
        await previous;
        try {
          const durationMinutes = 30;
          const end = new Date(candidate.scheduledAt.getTime() + durationMinutes * 60_000);
          const overlapping = appointments.some(
            (appointment) =>
              appointment.doctorId.equals(candidate.doctorId) &&
              appointment.status === 'booked' &&
              appointment.scheduledAt < end &&
              new Date(appointment.scheduledAt.getTime() + appointment.durationMinutes * 60_000) >
                candidate.scheduledAt,
          );
          if (overlapping) return { outcome: 'conflict' };

          const appointment: AppointmentDocument = {
            _id: new ObjectId(),
            patientId: candidate.patientId,
            doctorId: candidate.doctorId,
            scheduledAt: candidate.scheduledAt,
            durationMinutes,
            status: 'booked',
            createdAt: fixedNow,
            updatedAt: fixedNow,
          };
          appointments.push(appointment);
          return { outcome: 'created', appointment };
        } finally {
          release();
        }
      },
      findByPatientId: async () => [],
      findAll: async () => [],
      findById: async () => null,
      updateStatusIfBooked: async () => null,
    };
    const getProfile = mock.fn(async (_uid: string): Promise<PatientProfile> => patientProfile);
    const patients: PatientService = { ...createMockPatientService(), getProfile };
    const service = new AppointmentManagementService(repository, patients, () => fixedNow);

    const results = await Promise.allSettled([
      service.bookAppointment(PATIENT_UID, {
        doctorId: DOCTOR_ID,
        scheduledAt: '2026-12-28T10:00:00Z',
      }),
      service.bookAppointment(PATIENT_UID, {
        doctorId: DOCTOR_ID,
        scheduledAt: '2026-12-28T10:15:00Z',
      }),
    ]);

    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    assert.ok(rejected[0]?.status === 'rejected');
    assert.ok(rejected[0]?.reason instanceof AppointmentConflictError);
    assert.equal(appointments.length, 1);
  });
});
