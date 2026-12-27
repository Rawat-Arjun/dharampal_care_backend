import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';
import { ObjectId } from 'mongodb';
import {
  AppointmentNotFoundError,
} from '../src/modules/appointments/appointment.types.js';
import { DoctorNotFoundError } from '../src/modules/doctors/doctor.types.js';
import type { Doctor } from '../src/modules/doctors/doctor.types.js';
import type { DoctorService } from '../src/modules/doctors/doctor.service.js';
import type { PatientProfile } from '../src/modules/patients/patient.types.js';
import { PatientProfileNotFoundError } from '../src/modules/patients/patient.types.js';
import type { PatientService } from '../src/modules/patients/patient.service.js';
import type {
  CreateQueueEntryResult,
  QueueEntryDocument,
  QueueEntryFilters,
  QueueRepository,
  StartServingResult,
} from '../src/modules/queue/queue.repository.js';
import { QueueManagementService } from '../src/modules/queue/queue.service.js';
import {
  QUEUE_ESTIMATE_NOTE,
  QueueConflictError,
  QueueForbiddenError,
  QueueNotFoundError,
  QueuePatientNotFoundError,
  QueueValidationError,
  type QueuePriority,
  type QueueStatus,
} from '../src/modules/queue/queue.types.js';
import {
  createMockDoctorService,
  createMockPatientService,
} from './helpers.js';

const PATIENT_UID = 'firebase-patient-uid';
const PATIENT_ID = '64b7f0c2a1b2c3d4e5f60718';
const OTHER_PATIENT_ID = '64b7f0c2a1b2c3d4e5f60799';
const DOCTOR_ID = '64b7f0c2a1b2c3d4e5f60719';
const APPOINTMENT_ID = '64b7f0c2a1b2c3d4e5f60720';
const QUEUE_ENTRY_ID = '64b7f0c2a1b2c3d4e5f60721';
const fixedNow = new Date('2026-12-27T10:00:00.000Z');
const createdAt = new Date('2026-12-27T09:00:00.000Z');

const patientProfile: PatientProfile = {
  id: PATIENT_ID,
  firebaseUid: PATIENT_UID,
  fullName: 'Asha Patient',
  dateOfBirth: '1990-05-15',
  gender: 'female',
  createdAt: '2026-12-27T09:00:00.000Z',
  updatedAt: '2026-12-27T09:00:00.000Z',
};

const sampleDoctor: Doctor = {
  id: DOCTOR_ID,
  fullName: 'Dr. Ramesh Kumar',
  specialization: 'Cardiology',
  consultationDurationMinutes: 20,
  availabilityStatus: 'active',
  createdAt: '2026-12-27T09:00:00.000Z',
  updatedAt: '2026-12-27T09:00:00.000Z',
};

function storedQueueEntry(overrides: Partial<QueueEntryDocument> = {}): QueueEntryDocument {
  return {
    _id: new ObjectId(QUEUE_ENTRY_ID),
    patientId: new ObjectId(PATIENT_ID),
    doctorId: new ObjectId(DOCTOR_ID),
    appointmentId: null,
    tokenNumber: 1,
    queueDate: '2026-12-27',
    priority: 'normal',
    status: 'waiting',
    createdAt,
    updatedAt: createdAt,
    ...overrides,
  };
}

interface SetupOptions {
  createEntry?: (candidate: {
    patientId: ObjectId;
    doctorId: ObjectId;
    appointmentId: ObjectId | null;
    queueDate: string;
    priority: QueuePriority;
  }) => Promise<CreateQueueEntryResult>;
  startServing?: () => Promise<StartServingResult>;
  getProfile?: PatientService['getProfile'];
  getDoctorById?: DoctorService['getDoctorById'];
}

function setup(options: SetupOptions = {}) {
  const createEntry = mock.fn(
    async (candidate: {
      patientId: ObjectId;
      doctorId: ObjectId;
      appointmentId: ObjectId | null;
      queueDate: string;
      priority: QueuePriority;
    }): Promise<CreateQueueEntryResult> => {
      if (options.createEntry) return options.createEntry(candidate);
      return { outcome: 'created', queueEntry: storedQueueEntry() };
    },
  );
  const findAll = mock.fn(
    async (_filters: QueueEntryFilters): Promise<QueueEntryDocument[]> => [storedQueueEntry()],
  );
  const findById = mock.fn(
    async (_id: ObjectId): Promise<QueueEntryDocument | null> => storedQueueEntry(),
  );
  const findActiveByPatientId = mock.fn(
    async (_patientId: ObjectId): Promise<QueueEntryDocument[]> => [storedQueueEntry()],
  );
  const findActiveByDoctorAndDate = mock.fn(
    async (_doctorId: ObjectId, _queueDate: string): Promise<QueueEntryDocument[]> => [
      storedQueueEntry(),
    ],
  );
  const updateStatusIfIn = mock.fn(
    async (
      _id: ObjectId,
      _fromStatuses: readonly QueueStatus[],
      toStatus: QueueStatus,
    ): Promise<QueueEntryDocument | null> => storedQueueEntry({ status: toStatus }),
  );
  const markEmergencyIfEligible = mock.fn(
    async (_id: ObjectId): Promise<QueueEntryDocument | null> =>
      storedQueueEntry({ priority: 'emergency' }),
  );
  const startServing = mock.fn(
    async (_id: ObjectId): Promise<StartServingResult> => {
      if (options.startServing) return options.startServing();
      return { outcome: 'updated', queueEntry: storedQueueEntry({ status: 'serving' }) };
    },
  );

  const repository: QueueRepository = {
    ensureIndexes: async () => undefined,
    createEntry,
    findAll,
    findById,
    findActiveByPatientId,
    findActiveByDoctorAndDate,
    updateStatusIfIn,
    markEmergencyIfEligible,
    startServing,
  };

  const getProfile = mock.fn(
    options.getProfile ??
      (async (_firebaseUid: string): Promise<PatientProfile> => patientProfile),
  );
  const patients: PatientService = { ...createMockPatientService(), getProfile };

  const getDoctorById = mock.fn(
    options.getDoctorById ??
      (async (_id: string): Promise<Doctor> => sampleDoctor),
  );
  const doctors: DoctorService = { ...createMockDoctorService(), getDoctorById };

  const service = new QueueManagementService(repository, doctors, patients, () => fixedNow);

  return {
    service,
    createEntry,
    findAll,
    findById,
    findActiveByPatientId,
    findActiveByDoctorAndDate,
    updateStatusIfIn,
    markEmergencyIfEligible,
    startServing,
    getProfile,
    getDoctorById,
  };
}

describe('QueueManagementService', () => {
  it('creates a walk-in entry with defaults and converts appointment ids to ObjectIds', async () => {
    const { service, createEntry } = setup();

    const entry = await service.createQueueEntry({
      patientId: PATIENT_ID,
      doctorId: DOCTOR_ID,
    });

    assert.equal(entry.id, QUEUE_ENTRY_ID);
    assert.equal(entry.appointmentId, null);
    const candidate = createEntry.mock.calls[0]?.arguments[0];
    assert.ok(candidate?.patientId.equals(new ObjectId(PATIENT_ID)));
    assert.ok(candidate?.doctorId.equals(new ObjectId(DOCTOR_ID)));
    assert.equal(candidate?.appointmentId, null);
    assert.equal(candidate?.queueDate, '2026-12-27');
    assert.equal(candidate?.priority, 'normal');

    await service.createQueueEntry({
      patientId: PATIENT_ID,
      doctorId: DOCTOR_ID,
      appointmentId: APPOINTMENT_ID,
      queueDate: '2028-02-29',
      priority: 'emergency',
    });

    const second = createEntry.mock.calls[1]?.arguments[0];
    assert.ok(second?.appointmentId?.equals(new ObjectId(APPOINTMENT_ID)));
    assert.equal(second?.queueDate, '2028-02-29');
    assert.equal(second?.priority, 'emergency');
  });

  it('rejects invalid ids, queue dates and priorities before calling the repository', async () => {
    const { service, createEntry } = setup();
    const validBase = { patientId: PATIENT_ID, doctorId: DOCTOR_ID };

    for (const input of [
      { ...validBase, patientId: 'bad-id' },
      { ...validBase, doctorId: 'bad-id' },
      { ...validBase, appointmentId: 'bad-id' },
      { ...validBase, queueDate: '2026-12-27T00:00:00Z' },
      { ...validBase, queueDate: '2026-02-30' },
      { ...validBase, queueDate: '2027-02-29' },
      { ...validBase, queueDate: '27-12-2026' },
      { ...validBase, priority: 'urgent' as QueuePriority },
    ]) {
      await assert.rejects(
        () => service.createQueueEntry(input),
        QueueValidationError,
        `expected validation error for ${JSON.stringify(input)}`,
      );
    }

    assert.equal(createEntry.mock.callCount(), 0);
  });

  it('maps repository creation outcomes to domain errors', async () => {
    const cases: Array<
      [CreateQueueEntryResult, new (...args: never[]) => Error]
    > = [
      [{ outcome: 'doctor_not_found' }, DoctorNotFoundError],
      [{ outcome: 'doctor_inactive' }, QueueConflictError],
      [{ outcome: 'patient_not_found' }, QueuePatientNotFoundError],
      [{ outcome: 'appointment_not_found' }, AppointmentNotFoundError],
      [{ outcome: 'appointment_mismatch' }, QueueValidationError],
      [{ outcome: 'appointment_not_booked' }, QueueConflictError],
      [{ outcome: 'duplicate_appointment' }, QueueConflictError],
      [{ outcome: 'token_conflict' }, QueueConflictError],
    ];

    for (const [outcome, expectedError] of cases) {
      const { service } = setup({ createEntry: async () => outcome });
      await assert.rejects(
        () =>
          service.createQueueEntry({
            patientId: PATIENT_ID,
            doctorId: DOCTOR_ID,
          }),
        expectedError,
        JSON.stringify(outcome),
      );
    }
  });

  it('lists staff queue entries with optional filters and validates filter values', async () => {
    const { service, findAll } = setup();

    const all = await service.listQueueEntries({});
    assert.deepEqual(findAll.mock.calls[0]?.arguments[0], {});
    assert.equal(all.length, 1);
    assert.equal(all[0]?.id, QUEUE_ENTRY_ID);

    await service.listQueueEntries({ doctorId: DOCTOR_ID, date: '2026-12-27' });
    const filter = findAll.mock.calls[1]?.arguments[0] as {
      doctorId?: ObjectId;
      queueDate?: string;
    };
    assert.ok(filter.doctorId?.equals(new ObjectId(DOCTOR_ID)));
    assert.equal(filter.queueDate, '2026-12-27');

    const invalid = setup();
    for (const filters of [
      { doctorId: 'bad-id' },
      { date: '2026-02-30' },
      { date: 'not-a-date' },
    ]) {
      await assert.rejects(() => invalid.service.listQueueEntries(filters), QueueValidationError);
    }
    assert.equal(invalid.findAll.mock.callCount(), 0);
  });

  it('gets a queue entry by id and validates/maps missing entries', async () => {
    const { service, findById } = setup();

    const entry = await service.getQueueEntry(QUEUE_ENTRY_ID);
    assert.equal(entry.id, QUEUE_ENTRY_ID);
    assert.ok(findById.mock.calls[0]?.arguments[0]?.equals(new ObjectId(QUEUE_ENTRY_ID)));

    await assert.rejects(() => service.getQueueEntry('bad-id'), QueueValidationError);

    findById.mock.mockImplementationOnce(async () => null);
    await assert.rejects(() => service.getQueueEntry(QUEUE_ENTRY_ID), QueueNotFoundError);
  });

  it('calls only waiting entries', async () => {
    const { service, findById, updateStatusIfIn } = setup();

    const result = await service.callQueueEntry(QUEUE_ENTRY_ID);
    assert.equal(result.status, 'called');
    const [id, from, to] = updateStatusIfIn.mock.calls[0]?.arguments ?? [];
    assert.ok(id?.equals(new ObjectId(QUEUE_ENTRY_ID)));
    assert.deepEqual(from, ['waiting']);
    assert.equal(to, 'called');

    findById.mock.mockImplementationOnce(async () => storedQueueEntry({ status: 'called' }));
    await assert.rejects(() => service.callQueueEntry(QUEUE_ENTRY_ID), QueueConflictError);
    assert.equal(updateStatusIfIn.mock.callCount(), 1);

    const missing = setup();
    missing.findById.mock.mockImplementationOnce(async () => null);
    await assert.rejects(() => missing.service.callQueueEntry(QUEUE_ENTRY_ID), QueueNotFoundError);

    const raced = setup();
    raced.updateStatusIfIn.mock.mockImplementationOnce(async () => null);
    await assert.rejects(() => raced.service.callQueueEntry(QUEUE_ENTRY_ID), QueueConflictError);
  });

  it('completes only serving entries', async () => {
    const context = setup();
    context.findById.mock.mockImplementationOnce(async () => storedQueueEntry({ status: 'serving' }));
    context.updateStatusIfIn.mock.mockImplementationOnce(async () =>
      storedQueueEntry({ status: 'completed' }),
    );

    const result = await context.service.completeQueueEntry(QUEUE_ENTRY_ID);
    assert.equal(result.status, 'completed');
    const [, from, to] = context.updateStatusIfIn.mock.calls[0]?.arguments ?? [];
    assert.deepEqual(from, ['serving']);
    assert.equal(to, 'completed');

    for (const status of ['waiting', 'called', 'completed', 'skipped', 'cancelled'] as const) {
      const invalid = setup();
      invalid.findById.mock.mockImplementationOnce(async () => storedQueueEntry({ status }));
      await assert.rejects(
        () => invalid.service.completeQueueEntry(QUEUE_ENTRY_ID),
        QueueConflictError,
        status,
      );
      assert.equal(invalid.updateStatusIfIn.mock.callCount(), 0);
    }
  });

  it('skips waiting or called entries only', async () => {
    for (const status of ['waiting', 'called'] as const) {
      const context = setup();
      context.findById.mock.mockImplementationOnce(async () => storedQueueEntry({ status }));
      context.updateStatusIfIn.mock.mockImplementationOnce(async () =>
        storedQueueEntry({ status: 'skipped' }),
      );

      const result = await context.service.skipQueueEntry(QUEUE_ENTRY_ID);
      assert.equal(result.status, 'skipped');
      const [, from, to] = context.updateStatusIfIn.mock.calls[0]?.arguments ?? [];
      assert.deepEqual(from, ['waiting', 'called']);
      assert.equal(to, 'skipped');
    }

    for (const status of ['serving', 'completed', 'skipped', 'cancelled'] as const) {
      const invalid = setup();
      invalid.findById.mock.mockImplementationOnce(async () => storedQueueEntry({ status }));
      await assert.rejects(
        () => invalid.service.skipQueueEntry(QUEUE_ENTRY_ID),
        QueueConflictError,
      );
      assert.equal(invalid.updateStatusIfIn.mock.callCount(), 0);
    }
  });

  it('cancels waiting or called entries only', async () => {
    for (const status of ['waiting', 'called'] as const) {
      const context = setup();
      context.findById.mock.mockImplementationOnce(async () => storedQueueEntry({ status }));
      context.updateStatusIfIn.mock.mockImplementationOnce(async () =>
        storedQueueEntry({ status: 'cancelled' }),
      );

      const result = await context.service.cancelQueueEntry(QUEUE_ENTRY_ID);
      assert.equal(result.status, 'cancelled');
      const [, from, to] = context.updateStatusIfIn.mock.calls[0]?.arguments ?? [];
      assert.deepEqual(from, ['waiting', 'called']);
      assert.equal(to, 'cancelled');
    }

    for (const status of ['serving', 'completed', 'skipped', 'cancelled'] as const) {
      const invalid = setup();
      invalid.findById.mock.mockImplementationOnce(async () => storedQueueEntry({ status }));
      await assert.rejects(
        () => invalid.service.cancelQueueEntry(QUEUE_ENTRY_ID),
        QueueConflictError,
      );
      assert.equal(invalid.updateStatusIfIn.mock.callCount(), 0);
    }
  });

  it('serves only called entries and maps serving conflicts', async () => {
    const context = setup();
    context.findById.mock.mockImplementationOnce(async () => storedQueueEntry({ status: 'called' }));
    const result = await context.service.serveQueueEntry(QUEUE_ENTRY_ID);
    assert.equal(result.status, 'serving');
    assert.ok(
      context.startServing.mock.calls[0]?.arguments[0]?.equals(new ObjectId(QUEUE_ENTRY_ID)),
    );

    const waiting = setup();
    await assert.rejects(() => waiting.service.serveQueueEntry(QUEUE_ENTRY_ID), QueueConflictError);
    assert.equal(waiting.startServing.mock.callCount(), 0);

    const notEligible = setup({
      startServing: async () => ({ outcome: 'not_eligible' }),
    });
    notEligible.findById.mock.mockImplementationOnce(async () =>
      storedQueueEntry({ status: 'called' }),
    );
    await assert.rejects(
      () => notEligible.service.serveQueueEntry(QUEUE_ENTRY_ID),
      QueueConflictError,
    );

    const servingConflict = setup({
      startServing: async () => ({ outcome: 'serving_conflict' }),
    });
    servingConflict.findById.mock.mockImplementationOnce(async () =>
      storedQueueEntry({ status: 'called' }),
    );
    await assert.rejects(
      () => servingConflict.service.serveQueueEntry(QUEUE_ENTRY_ID),
      /Another patient is already being served by this doctor/,
    );

    const missing = setup();
    missing.findById.mock.mockImplementationOnce(async () => null);
    await assert.rejects(() => missing.service.serveQueueEntry(QUEUE_ENTRY_ID), QueueNotFoundError);

    await assert.rejects(() => setup().service.serveQueueEntry('bad-id'), QueueValidationError);
  });

  it('marks waiting or called entries as emergency only', async () => {
    for (const status of ['waiting', 'called'] as const) {
      const context = setup();
      context.findById.mock.mockImplementationOnce(async () => storedQueueEntry({ status }));
      context.markEmergencyIfEligible.mock.mockImplementationOnce(async () =>
        storedQueueEntry({ status, priority: 'emergency' }),
      );

      const result = await context.service.markQueueEntryEmergency(QUEUE_ENTRY_ID);
      assert.equal(result.priority, 'emergency');
      assert.ok(
        context.markEmergencyIfEligible.mock.calls[0]?.arguments[0]?.equals(
          new ObjectId(QUEUE_ENTRY_ID),
        ),
      );
    }

    for (const status of ['serving', 'completed', 'skipped', 'cancelled'] as const) {
      const invalid = setup();
      invalid.findById.mock.mockImplementationOnce(async () => storedQueueEntry({ status }));
      await assert.rejects(
        () => invalid.service.markQueueEntryEmergency(QUEUE_ENTRY_ID),
        QueueConflictError,
      );
      assert.equal(invalid.markEmergencyIfEligible.mock.callCount(), 0);
    }

    const raced = setup();
    raced.markEmergencyIfEligible.mock.mockImplementationOnce(async () => null);
    await assert.rejects(
      () => raced.service.markQueueEntryEmergency(QUEUE_ENTRY_ID),
      QueueConflictError,
    );

    const missing = setup();
    missing.findById.mock.mockImplementationOnce(async () => null);
    await assert.rejects(
      () => missing.service.markQueueEntryEmergency(QUEUE_ENTRY_ID),
      QueueNotFoundError,
    );
  });

  it('lists only active queue entries for the authenticated patient profile', async () => {
    const { service, getProfile, findActiveByPatientId } = setup();

    const result = await service.listMyActiveQueueEntries(PATIENT_UID);

    assert.deepEqual(getProfile.mock.calls[0]?.arguments, [PATIENT_UID]);
    assert.ok(
      findActiveByPatientId.mock.calls[0]?.arguments[0]?.equals(new ObjectId(PATIENT_ID)),
    );
    assert.equal(result.length, 1);
    assert.equal(result[0]?.id, QUEUE_ENTRY_ID);

    const missingProfile = setup({
      getProfile: async () => {
        throw new PatientProfileNotFoundError();
      },
    });
    await assert.rejects(
      () => missingProfile.service.listMyActiveQueueEntries(PATIENT_UID),
      PatientProfileNotFoundError,
    );
    assert.equal(missingProfile.findActiveByPatientId.mock.callCount(), 0);
  });

  it('prevents patients from viewing another patient queue entry status', async () => {
    const { service, findById, getDoctorById, findActiveByDoctorAndDate } = setup();
    findById.mock.mockImplementationOnce(async () =>
      storedQueueEntry({ patientId: new ObjectId(OTHER_PATIENT_ID) }),
    );

    await assert.rejects(
      () => service.getMyQueueStatus(PATIENT_UID, QUEUE_ENTRY_ID),
      QueueForbiddenError,
    );
    assert.equal(getDoctorById.mock.callCount(), 0);
    assert.equal(findActiveByDoctorAndDate.mock.callCount(), 0);

    const missing = setup();
    missing.findById.mock.mockImplementationOnce(async () => null);
    await assert.rejects(
      () => missing.service.getMyQueueStatus(PATIENT_UID, QUEUE_ENTRY_ID),
      QueueNotFoundError,
    );

    await assert.rejects(
      () => setup().service.getMyQueueStatus(PATIENT_UID, 'bad-id'),
      QueueValidationError,
    );

    const missingProfile = setup({
      getProfile: async () => {
        throw new PatientProfileNotFoundError();
      },
    });
    await assert.rejects(
      () => missingProfile.service.getMyQueueStatus(PATIENT_UID, QUEUE_ENTRY_ID),
      PatientProfileNotFoundError,
    );
    assert.equal(missingProfile.findById.mock.callCount(), 0);
  });

  it('returns no position and zero ETA for terminal queue statuses', async () => {
    for (const status of ['completed', 'skipped', 'cancelled'] as const) {
      const context = setup();
      context.findById.mock.mockImplementationOnce(async () => storedQueueEntry({ status }));

      const view = await context.service.getMyQueueStatus(PATIENT_UID, QUEUE_ENTRY_ID);

      assert.equal(view.queueEntry.status, status);
      assert.equal(view.position, null);
      assert.equal(view.estimatedWaitMinutes, 0);
      assert.equal(view.estimateNote, QUEUE_ESTIMATE_NOTE);
      assert.equal(context.getDoctorById.mock.callCount(), 0);
      assert.equal(context.findActiveByDoctorAndDate.mock.callCount(), 0);
    }
  });

  it('calculates emergency ordering, FIFO positions and estimated waiting time', async () => {
    const target = storedQueueEntry({
      _id: new ObjectId('64b7f0c2a1b2c3d4e5f60741'),
      tokenNumber: 1,
      createdAt: new Date('2026-12-27T09:10:00.000Z'),
      priority: 'normal',
      status: 'waiting',
    });
    const activeEntries = [
      target,
      storedQueueEntry({
        _id: new ObjectId('64b7f0c2a1b2c3d4e5f60742'),
        tokenNumber: 4,
        createdAt: new Date('2026-12-27T09:30:00.000Z'),
        priority: 'emergency',
      }),
      storedQueueEntry({
        _id: new ObjectId('64b7f0c2a1b2c3d4e5f60743'),
        tokenNumber: 3,
        createdAt: new Date('2026-12-27T09:20:00.000Z'),
        priority: 'normal',
      }),
      storedQueueEntry({
        _id: new ObjectId('64b7f0c2a1b2c3d4e5f60744'),
        tokenNumber: 2,
        createdAt: new Date('2026-12-27T09:25:00.000Z'),
        priority: 'emergency',
      }),
    ];
    const { service, findById, findActiveByDoctorAndDate } = setup();
    findById.mock.mockImplementationOnce(async () => target);
    findActiveByDoctorAndDate.mock.mockImplementationOnce(async () => activeEntries);

    const view = await service.getMyQueueStatus(PATIENT_UID, target._id.toHexString());

    assert.equal(view.queueEntry.id, target._id.toHexString());
    // Order: emergency 09:25 (1), emergency 09:30 (2), normal 09:10 (3), normal 09:20 (4).
    assert.equal(view.position, 3);
    assert.equal(view.estimatedWaitMinutes, 40);
    assert.equal(view.estimateNote, QUEUE_ESTIMATE_NOTE);
    assert.match(view.estimateNote, /estimate/i);
    assert.ok(
      findActiveByDoctorAndDate.mock.calls[0]?.arguments[0]?.equals(new ObjectId(DOCTOR_ID)),
    );
    assert.equal(findActiveByDoctorAndDate.mock.calls[0]?.arguments[1], '2026-12-27');
  });

  it('places a serving patient ahead and uses the doctor current consultation duration', async () => {
    const waiting = storedQueueEntry({
      _id: new ObjectId('64b7f0c2a1b2c3d4e5f60751'),
      createdAt: new Date('2026-12-27T09:05:00.000Z'),
      priority: 'emergency',
    });
    const serving = storedQueueEntry({
      _id: new ObjectId('64b7f0c2a1b2c3d4e5f60752'),
      tokenNumber: 2,
      createdAt: new Date('2026-12-27T09:40:00.000Z'),
      priority: 'normal',
      status: 'serving',
    });
    const { service, findById, findActiveByDoctorAndDate, getDoctorById } = setup({
      getDoctorById: async () => ({ ...sampleDoctor, consultationDurationMinutes: 15 }),
    });
    findById.mock.mockImplementationOnce(async () => waiting);
    findActiveByDoctorAndDate.mock.mockImplementationOnce(async () => [waiting, serving]);

    const view = await service.getMyQueueStatus(PATIENT_UID, waiting._id.toHexString());

    assert.equal(view.position, 2);
    assert.equal(view.estimatedWaitMinutes, 15);
    assert.equal(getDoctorById.mock.callCount(), 1);
    assert.equal(getDoctorById.mock.calls[0]?.arguments[0], DOCTOR_ID);
  });

  it('returns zero ETA when an active entry disappears from the active ordering', async () => {
    const { service, findActiveByDoctorAndDate } = setup();
    findActiveByDoctorAndDate.mock.mockImplementationOnce(async () => []);

    const view = await service.getMyQueueStatus(PATIENT_UID, QUEUE_ENTRY_ID);

    assert.equal(view.position, null);
    assert.equal(view.estimatedWaitMinutes, 0);
  });

  it('sorts staff listings using queue ordering within each doctor and date', async () => {
    const normalFirst = storedQueueEntry({
      _id: new ObjectId('64b7f0c2a1b2c3d4e5f60761'),
      createdAt: new Date('2026-12-27T09:00:00.000Z'),
      tokenNumber: 1,
      priority: 'normal',
    });
    const emergency = storedQueueEntry({
      _id: new ObjectId('64b7f0c2a1b2c3d4e5f60762'),
      createdAt: new Date('2026-12-27T09:30:00.000Z'),
      tokenNumber: 3,
      priority: 'emergency',
    });
    const normalSecond = storedQueueEntry({
      _id: new ObjectId('64b7f0c2a1b2c3d4e5f60763'),
      createdAt: new Date('2026-12-27T09:10:00.000Z'),
      tokenNumber: 2,
      priority: 'normal',
    });
    const { service, findAll } = setup();
    findAll.mock.mockImplementationOnce(async () => [normalFirst, normalSecond, emergency]);

    const list = await service.listQueueEntries({ doctorId: DOCTOR_ID, date: '2026-12-27' });

    assert.deepEqual(
      list.map((entry) => entry.id),
      [
        '64b7f0c2a1b2c3d4e5f60762',
        '64b7f0c2a1b2c3d4e5f60761',
        '64b7f0c2a1b2c3d4e5f60763',
      ],
    );
  });

  it('serializes concurrent registrations with unique sequential tokens', async () => {
    let lock: Promise<void> = Promise.resolve();
    const entries: QueueEntryDocument[] = [];
    const repository: QueueRepository = {
      ensureIndexes: async () => undefined,
      createEntry: async (candidate) => {
        const previous = lock;
        let release!: () => void;
        lock = new Promise<void>((resolve) => {
          release = resolve;
        });
        await previous;
        try {
          const maxToken = entries
            .filter(
              (entry) =>
                entry.doctorId.equals(candidate.doctorId) &&
                entry.queueDate === candidate.queueDate,
            )
            .reduce((max, entry) => Math.max(max, entry.tokenNumber), 0);
          const entry: QueueEntryDocument = {
            _id: new ObjectId(),
            patientId: candidate.patientId,
            doctorId: candidate.doctorId,
            appointmentId: candidate.appointmentId,
            tokenNumber: maxToken + 1,
            queueDate: candidate.queueDate,
            priority: candidate.priority,
            status: 'waiting',
            createdAt: fixedNow,
            updatedAt: fixedNow,
          };
          entries.push(entry);
          return { outcome: 'created', queueEntry: entry };
        } finally {
          release();
        }
      },
      findAll: async () => [],
      findById: async () => null,
      findActiveByPatientId: async () => [],
      findActiveByDoctorAndDate: async () => [],
      updateStatusIfIn: async () => null,
      markEmergencyIfEligible: async () => null,
      startServing: async () => ({ outcome: 'not_eligible' }),
    };
    const patients: PatientService = {
      ...createMockPatientService(),
      getProfile: async () => patientProfile,
    };
    const doctors: DoctorService = {
      ...createMockDoctorService(),
      getDoctorById: async () => sampleDoctor,
    };
    const service = new QueueManagementService(repository, doctors, patients, () => fixedNow);

    const results = await Promise.all(
      Array.from({ length: 5 }, (_, index) =>
        service.createQueueEntry({
          patientId: PATIENT_ID,
          doctorId: DOCTOR_ID,
          priority: index % 2 === 0 ? 'normal' : 'emergency',
        }),
      ),
    );

    assert.deepEqual(
      results.map((entry) => entry.tokenNumber).sort((a, b) => a - b),
      [1, 2, 3, 4, 5],
    );
    assert.equal(new Set(results.map((entry) => entry.tokenNumber)).size, 5);
    assert.equal(entries.length, 5);
    assert.ok(entries.every((entry) => entry.status === 'waiting'));
  });

  it('only lets one concurrent called patient start serving per doctor', async () => {
    const first = storedQueueEntry({
      _id: new ObjectId('64b7f0c2a1b2c3d4e5f60771'),
      patientId: new ObjectId(PATIENT_ID),
      status: 'called',
      tokenNumber: 1,
    });
    const second = storedQueueEntry({
      _id: new ObjectId('64b7f0c2a1b2c3d4e5f60772'),
      patientId: new ObjectId(OTHER_PATIENT_ID),
      status: 'called',
      tokenNumber: 2,
    });
    const entries = new Map<string, QueueEntryDocument>([
      [first._id.toHexString(), first],
      [second._id.toHexString(), second],
    ]);

    let lock: Promise<void> = Promise.resolve();
    const repository: QueueRepository = {
      ensureIndexes: async () => undefined,
      createEntry: async () => ({ outcome: 'token_conflict' }),
      findAll: async () => [],
      findById: async (id) => entries.get(id.toHexString()) ?? null,
      findActiveByPatientId: async () => [],
      findActiveByDoctorAndDate: async () => [],
      updateStatusIfIn: async () => null,
      markEmergencyIfEligible: async () => null,
      startServing: async (id) => {
        const previous = lock;
        let release!: () => void;
        lock = new Promise<void>((resolve) => {
          release = resolve;
        });
        await previous;
        try {
          const target = entries.get(id.toHexString());
          if (!target || target.status !== 'called') {
            return { outcome: 'not_eligible' };
          }
          const servingExists = [...entries.values()].some(
            (entry) => entry.doctorId.equals(target.doctorId) && entry.status === 'serving',
          );
          if (servingExists) {
            return { outcome: 'serving_conflict' };
          }
          const updated: QueueEntryDocument = { ...target, status: 'serving', updatedAt: fixedNow };
          entries.set(id.toHexString(), updated);
          return { outcome: 'updated', queueEntry: updated };
        } finally {
          release();
        }
      },
    };
    const patients: PatientService = {
      ...createMockPatientService(),
      getProfile: async () => patientProfile,
    };
    const doctors: DoctorService = {
      ...createMockDoctorService(),
      getDoctorById: async () => sampleDoctor,
    };
    const service = new QueueManagementService(repository, doctors, patients, () => fixedNow);

    const results = await Promise.allSettled([
      service.serveQueueEntry(first._id.toHexString()),
      service.serveQueueEntry(second._id.toHexString()),
    ]);

    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    assert.ok(rejected[0]?.status === 'rejected');
    assert.ok(rejected[0].reason instanceof QueueConflictError);
    assert.equal(
      [...entries.values()].filter((entry) => entry.status === 'serving').length,
      1,
    );
  });
});
