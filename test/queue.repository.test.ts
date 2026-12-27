import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';
import { ObjectId, type Db } from 'mongodb';
import { APPOINTMENTS_COLLECTION } from '../src/modules/appointments/appointment.repository.js';
import { DOCTORS_COLLECTION } from '../src/modules/doctors/doctor.repository.js';
import { PATIENTS_COLLECTION } from '../src/modules/patients/patient.repository.js';
import {
  MongoQueueRepository,
  QUEUE_COLLECTION,
  type QueueEntryDocument,
} from '../src/modules/queue/queue.repository.js';

const patientId = new ObjectId('64b7f0c2a1b2c3d4e5f60718');
const otherPatientId = new ObjectId('64b7f0c2a1b2c3d4e5f60799');
const doctorId = new ObjectId('64b7f0c2a1b2c3d4e5f60719');
const otherDoctorId = new ObjectId('64b7f0c2a1b2c3d4e5f60798');
const appointmentId = new ObjectId('64b7f0c2a1b2c3d4e5f60720');
const queueEntryId = new ObjectId('64b7f0c2a1b2c3d4e5f60721');
const createdAt = new Date('2026-12-27T10:00:00.000Z');
const queueDate = '2026-12-27';

function storedQueueEntry(overrides: Partial<QueueEntryDocument> = {}): QueueEntryDocument {
  return {
    _id: queueEntryId,
    patientId,
    doctorId,
    appointmentId,
    tokenNumber: 1,
    queueDate,
    priority: 'normal',
    status: 'waiting',
    createdAt,
    updatedAt: createdAt,
    ...overrides,
  };
}

interface FakeOptions {
  doctor?: { _id: ObjectId; availabilityStatus: string } | null;
  patientExists?: boolean;
  appointment?: {
    _id: ObjectId;
    patientId: ObjectId;
    doctorId: ObjectId;
    status: string;
  } | null;
  existingForAppointment?: QueueEntryDocument | null;
  lastEntry?: QueueEntryDocument | null;
  findByIdResult?: QueueEntryDocument | null;
  updateStatusResult?: QueueEntryDocument | null;
  markEmergencyResult?: QueueEntryDocument | null;
  startServingResult?: QueueEntryDocument | null;
  startServingError?: unknown;
  transactionError?: unknown;
  duplicateKeyOnInsert?: { keyPattern?: Record<string, number> };
  listResult?: QueueEntryDocument[];
}

function setupRepository(options: FakeOptions = {}) {
  const createIndex = mock.fn(async (_key: unknown, _options?: unknown) => 'index');

  const queueFindOne = mock.fn(async (filter: Record<string, unknown>, queryOptions?: unknown) => {
    if ('appointmentId' in filter) {
      return options.existingForAppointment ?? null;
    }
    const sort = (queryOptions as { sort?: { tokenNumber?: number } } | undefined)?.sort;
    if (sort?.tokenNumber === -1) {
      return options.lastEntry ?? null;
    }
    if ('_id' in filter) {
      return options.findByIdResult ?? null;
    }
    return null;
  });

  const queueFindOneAndUpdate = mock.fn(
    async (
      filter: Record<string, unknown>,
      update: Record<string, unknown>,
      _options?: unknown,
    ) => {
      if (options.startServingError !== undefined) {
        throw options.startServingError;
      }
      const set = (update.$set ?? {}) as { priority?: string };
      if (filter.status === 'called') {
        return options.startServingResult ?? null;
      }
      if (set.priority === 'emergency') {
        return options.markEmergencyResult ?? null;
      }
      return options.updateStatusResult ?? null;
    },
  );

  const insertOne = mock.fn(async (document: QueueEntryDocument, _options?: unknown) => {
    if (options.duplicateKeyOnInsert) {
      throw Object.assign(new Error('E11000 duplicate key'), {
        code: 11000,
        keyPattern: options.duplicateKeyOnInsert.keyPattern,
      });
    }
    return { acknowledged: true, insertedId: document._id };
  });

  const listResult = options.listResult ?? [];
  const toArray = mock.fn(async () => listResult);
  const sort = mock.fn((_spec: Record<string, unknown>) => ({ toArray }));
  const find = mock.fn((_filter: unknown) => ({ sort }));

  const doctorFindOneAndUpdate = mock.fn(
    async (_filter: unknown, _update: unknown, _options?: unknown) =>
      options.doctor !== undefined
        ? options.doctor
        : { _id: doctorId, availabilityStatus: 'active' },
  );
  const patientFindOne = mock.fn(
    async (_filter: unknown, _options?: unknown) =>
      options.patientExists === false ? null : { _id: patientId },
  );
  const appointmentFindOne = mock.fn(
    async (_filter: unknown, _options?: unknown) =>
      options.appointment !== undefined
        ? options.appointment
        : { _id: appointmentId, patientId, doctorId, status: 'booked' },
  );

  const session = {
    withTransaction: mock.fn(async (callback: () => Promise<void>) => {
      if (options.transactionError !== undefined) {
        throw options.transactionError;
      }
      await callback();
    }),
    endSession: mock.fn(async () => undefined),
  };
  const startSession = mock.fn(() => session);

  const queueCollection = {
    createIndex,
    findOne: queueFindOne,
    findOneAndUpdate: queueFindOneAndUpdate,
    insertOne,
    find,
  };
  const doctorsCollection = { findOneAndUpdate: doctorFindOneAndUpdate };
  const patientsCollection = { findOne: patientFindOne };
  const appointmentsCollection = { findOne: appointmentFindOne };

  const collection = mock.fn((name: string) => {
    if (name === QUEUE_COLLECTION) return queueCollection;
    if (name === DOCTORS_COLLECTION) return doctorsCollection;
    if (name === PATIENTS_COLLECTION) return patientsCollection;
    if (name === APPOINTMENTS_COLLECTION) return appointmentsCollection;
    throw new Error(`Unexpected collection ${name}`);
  });
  const db = { collection, client: { startSession } } as unknown as Db;
  const repository = new MongoQueueRepository(db);

  return {
    repository,
    createIndex,
    queueFindOne,
    queueFindOneAndUpdate,
    insertOne,
    find,
    sort,
    toArray,
    doctorFindOneAndUpdate,
    patientFindOne,
    appointmentFindOne,
    session,
    startSession,
  };
}

describe('MongoQueueRepository', () => {
  it('creates queue indexes including unique token, appointment and serving guards', async () => {
    const { repository, createIndex, doctorFindOneAndUpdate } = setupRepository();

    await repository.ensureIndexes();

    assert.equal(createIndex.mock.callCount(), 5);
    const calls = createIndex.mock.calls.map(
      (call) => call.arguments as [Record<string, number>, Record<string, unknown>],
    );
    const byName = new Map(calls.map(([key, options]) => [String(options.name), { key, options }]));

    assert.deepEqual(byName.get('doctor_date_token_unique'), {
      key: { doctorId: 1, queueDate: 1, tokenNumber: 1 },
      options: { name: 'doctor_date_token_unique', unique: true },
    });
    assert.deepEqual(byName.get('appointment_unique'), {
      key: { appointmentId: 1 },
      options: {
        name: 'appointment_unique',
        unique: true,
        partialFilterExpression: { appointmentId: { $type: 'objectId' } },
      },
    });
    assert.deepEqual(byName.get('doctor_serving_unique'), {
      key: { doctorId: 1 },
      options: {
        name: 'doctor_serving_unique',
        unique: true,
        partialFilterExpression: { status: 'serving' },
      },
    });
    assert.deepEqual(byName.get('patient_status_createdAt')?.key, {
      patientId: 1,
      status: 1,
      createdAt: 1,
    });
    assert.deepEqual(byName.get('doctor_date_status_priority_createdAt')?.key, {
      doctorId: 1,
      queueDate: 1,
      status: 1,
      priority: 1,
      createdAt: 1,
    });
    assert.equal(doctorFindOneAndUpdate.mock.callCount(), 0);
  });

  it('registers an appointment queue entry transactionally with the next sequential token', async () => {
    const lastEntry = storedQueueEntry({
      _id: new ObjectId('64b7f0c2a1b2c3d4e5f60730'),
      appointmentId: null,
      tokenNumber: 7,
    });
    const {
      repository,
      doctorFindOneAndUpdate,
      patientFindOne,
      appointmentFindOne,
      queueFindOne,
      insertOne,
      session,
    } = setupRepository({ lastEntry });

    const result = await repository.createEntry({
      patientId,
      doctorId,
      appointmentId,
      queueDate,
      priority: 'normal',
    });

    assert.equal(result.outcome, 'created');
    if (result.outcome !== 'created') return;
    const entry = result.queueEntry;
    assert.ok(entry._id instanceof ObjectId);
    assert.ok(entry.patientId.equals(patientId));
    assert.ok(entry.doctorId.equals(doctorId));
    assert.ok(entry.appointmentId?.equals(appointmentId));
    assert.equal(entry.tokenNumber, 8);
    assert.equal(entry.queueDate, queueDate);
    assert.equal(entry.priority, 'normal');
    assert.equal(entry.status, 'waiting');
    assert.ok(entry.createdAt instanceof Date);
    assert.ok(entry.updatedAt instanceof Date);

    assert.equal(session.withTransaction.mock.callCount(), 1);
    assert.equal(session.endSession.mock.callCount(), 1);

    const [doctorFilter, doctorUpdate, doctorOptions] = doctorFindOneAndUpdate.mock.calls[0]?.arguments ?? [];
    assert.deepEqual(doctorFilter, { _id: doctorId });
    assert.deepEqual(doctorUpdate, { $inc: { queueVersion: 1 } });
    assert.deepEqual(doctorOptions, { returnDocument: 'after', session });

    assert.deepEqual(patientFindOne.mock.calls[0]?.arguments, [{ _id: patientId }, { session }]);
    assert.deepEqual(appointmentFindOne.mock.calls[0]?.arguments, [
      { _id: appointmentId },
      { session },
    ]);

    assert.equal(queueFindOne.mock.callCount(), 2);
    assert.deepEqual(queueFindOne.mock.calls[0]?.arguments, [
      { appointmentId },
      { session },
    ]);
    assert.deepEqual(queueFindOne.mock.calls[1]?.arguments, [
      { doctorId, queueDate },
      { projection: { tokenNumber: 1 }, sort: { tokenNumber: -1 }, session },
    ]);

    assert.equal(insertOne.mock.callCount(), 1);
    assert.equal(insertOne.mock.calls[0]?.arguments[0], entry);
    assert.deepEqual(insertOne.mock.calls[0]?.arguments[1], { session });
  });

  it('registers a walk-in without an appointment using token 1 when the queue is empty', async () => {
    const { repository, appointmentFindOne, queueFindOne, insertOne } = setupRepository();

    const result = await repository.createEntry({
      patientId,
      doctorId,
      appointmentId: null,
      queueDate,
      priority: 'emergency',
    });

    assert.equal(result.outcome, 'created');
    if (result.outcome !== 'created') return;
    assert.equal(result.queueEntry.tokenNumber, 1);
    assert.equal(result.queueEntry.appointmentId, null);
    assert.equal(result.queueEntry.priority, 'emergency');
    assert.equal(appointmentFindOne.mock.callCount(), 0);
    assert.equal(queueFindOne.mock.callCount(), 1);
    assert.deepEqual(queueFindOne.mock.calls[0]?.arguments[0], { doctorId, queueDate });
    assert.equal(insertOne.mock.callCount(), 1);
  });

  it('returns doctor_not_found without further lookups when the doctor is missing', async () => {
    const { repository, doctorFindOneAndUpdate, patientFindOne, queueFindOne, insertOne, session } =
      setupRepository({ doctor: null });

    const result = await repository.createEntry({
      patientId,
      doctorId,
      appointmentId: null,
      queueDate,
      priority: 'normal',
    });

    assert.deepEqual(result, { outcome: 'doctor_not_found' });
    assert.equal(doctorFindOneAndUpdate.mock.callCount(), 1);
    assert.equal(patientFindOne.mock.callCount(), 0);
    assert.equal(queueFindOne.mock.callCount(), 0);
    assert.equal(insertOne.mock.callCount(), 0);
    assert.equal(session.endSession.mock.callCount(), 1);
  });

  it('returns doctor_inactive without checking the patient, token or inserting', async () => {
    const { repository, patientFindOne, queueFindOne, insertOne } = setupRepository({
      doctor: { _id: doctorId, availabilityStatus: 'inactive' },
    });

    const result = await repository.createEntry({
      patientId,
      doctorId,
      appointmentId: null,
      queueDate,
      priority: 'normal',
    });

    assert.deepEqual(result, { outcome: 'doctor_inactive' });
    assert.equal(patientFindOne.mock.callCount(), 0);
    assert.equal(queueFindOne.mock.callCount(), 0);
    assert.equal(insertOne.mock.callCount(), 0);
  });

  it('returns patient_not_found without checking appointments, tokens or inserting', async () => {
    const { repository, appointmentFindOne, queueFindOne, insertOne } = setupRepository({
      patientExists: false,
    });

    const result = await repository.createEntry({
      patientId,
      doctorId,
      appointmentId,
      queueDate,
      priority: 'normal',
    });

    assert.deepEqual(result, { outcome: 'patient_not_found' });
    assert.equal(appointmentFindOne.mock.callCount(), 0);
    assert.equal(queueFindOne.mock.callCount(), 0);
    assert.equal(insertOne.mock.callCount(), 0);
  });

  it('validates that a referenced appointment exists, matches and is still booked', async () => {
    const cases: Array<[FakeOptions['appointment'], string]> = [
      [null, 'appointment_not_found'],
      [{ _id: appointmentId, patientId: otherPatientId, doctorId, status: 'booked' }, 'appointment_mismatch'],
      [{ _id: appointmentId, patientId, doctorId: otherDoctorId, status: 'booked' }, 'appointment_mismatch'],
      [{ _id: appointmentId, patientId, doctorId, status: 'cancelled' }, 'appointment_not_booked'],
      [{ _id: appointmentId, patientId, doctorId, status: 'completed' }, 'appointment_not_booked'],
    ];

    for (const [appointment, expected] of cases) {
      const { repository, queueFindOne, insertOne } = setupRepository({ appointment });
      const result = await repository.createEntry({
        patientId,
        doctorId,
        appointmentId,
        queueDate,
        priority: 'normal',
      });
      assert.deepEqual(result, { outcome: expected }, expected);
      assert.equal(queueFindOne.mock.callCount(), 0);
      assert.equal(insertOne.mock.callCount(), 0);
    }
  });

  it('returns duplicate_appointment when the appointment already has a queue entry', async () => {
    const existing = storedQueueEntry({ status: 'cancelled' });
    const { repository, queueFindOne, insertOne } = setupRepository({
      existingForAppointment: existing,
    });

    const result = await repository.createEntry({
      patientId,
      doctorId,
      appointmentId,
      queueDate,
      priority: 'normal',
    });

    assert.deepEqual(result, { outcome: 'duplicate_appointment' });
    assert.equal(queueFindOne.mock.callCount(), 1);
    assert.deepEqual(queueFindOne.mock.calls[0]?.arguments[0], { appointmentId });
    assert.equal(insertOne.mock.callCount(), 0);
  });

  it('maps insert duplicate-key errors to token or appointment conflicts', async () => {
    const tokenConflict = setupRepository({
      duplicateKeyOnInsert: { keyPattern: { doctorId: 1, queueDate: 1, tokenNumber: 1 } },
    });
    const tokenResult = await tokenConflict.repository.createEntry({
      patientId,
      doctorId,
      appointmentId: null,
      queueDate,
      priority: 'normal',
    });
    assert.deepEqual(tokenResult, { outcome: 'token_conflict' });
    assert.equal(tokenConflict.session.endSession.mock.callCount(), 1);

    const appointmentConflict = setupRepository({
      duplicateKeyOnInsert: { keyPattern: { appointmentId: 1 } },
    });
    const appointmentResult = await appointmentConflict.repository.createEntry({
      patientId,
      doctorId,
      appointmentId,
      queueDate,
      priority: 'normal',
    });
    assert.deepEqual(appointmentResult, { outcome: 'duplicate_appointment' });
    assert.equal(appointmentConflict.session.endSession.mock.callCount(), 1);
  });

  it('ends the session and rethrows unexpected transaction errors', async () => {
    const { repository, session } = setupRepository({
      transactionError: new Error('transaction failed'),
    });

    await assert.rejects(
      () =>
        repository.createEntry({
          patientId,
          doctorId,
          appointmentId: null,
          queueDate,
          priority: 'normal',
        }),
      /transaction failed/,
    );
    assert.equal(session.endSession.mock.callCount(), 1);
  });

  it('lists queue entries with optional doctor and date filters', async () => {
    const list = [storedQueueEntry()];
    const { repository, find, sort } = setupRepository({ listResult: list });

    const all = await repository.findAll({});
    assert.deepEqual(all, list);
    assert.deepEqual(find.mock.calls[0]?.arguments[0], {});
    assert.deepEqual(sort.mock.calls[0]?.arguments[0], {
      queueDate: 1,
      doctorId: 1,
      createdAt: 1,
      tokenNumber: 1,
    });

    await repository.findAll({ doctorId, queueDate });
    assert.deepEqual(find.mock.calls[1]?.arguments[0], { doctorId, queueDate });
  });

  it('finds a queue entry by id and active queues for a patient or doctor/day', async () => {
    const entry = storedQueueEntry();
    const list = [entry];
    const { repository, queueFindOne, find, sort } = setupRepository({
      findByIdResult: entry,
      listResult: list,
    });

    const byId = await repository.findById(entry._id);
    assert.equal(byId, entry);
    assert.deepEqual(queueFindOne.mock.calls[0]?.arguments[0], { _id: entry._id });

    const myActive = await repository.findActiveByPatientId(patientId);
    assert.deepEqual(myActive, list);
    assert.deepEqual(find.mock.calls[0]?.arguments[0], {
      patientId,
      status: { $in: ['waiting', 'called', 'serving'] },
    });
    assert.deepEqual(sort.mock.calls[0]?.arguments[0], { createdAt: 1, tokenNumber: 1 });

    const doctorActive = await repository.findActiveByDoctorAndDate(doctorId, queueDate);
    assert.deepEqual(doctorActive, list);
    assert.deepEqual(find.mock.calls[1]?.arguments[0], {
      doctorId,
      queueDate,
      status: { $in: ['waiting', 'called', 'serving'] },
    });
    assert.deepEqual(sort.mock.calls[1]?.arguments[0], {
      priority: 1,
      createdAt: 1,
      tokenNumber: 1,
    });
  });

  it('updates status atomically only from an allowed status', async () => {
    const updated = storedQueueEntry({ status: 'cancelled' });
    const { repository, queueFindOneAndUpdate } = setupRepository({
      updateStatusResult: updated,
    });

    const result = await repository.updateStatusIfIn(updated._id, ['waiting', 'called'], 'cancelled');

    assert.equal(result, updated);
    const [filter, update, options] = queueFindOneAndUpdate.mock.calls[0]?.arguments ?? [];
    assert.deepEqual(filter, { _id: updated._id, status: { $in: ['waiting', 'called'] } });
    const set = (update as { $set: { status: string; updatedAt: Date } }).$set;
    assert.equal(set.status, 'cancelled');
    assert.ok(set.updatedAt instanceof Date);
    assert.deepEqual(options, { returnDocument: 'after' });

    const missed = setupRepository({ updateStatusResult: null });
    assert.equal(await missed.repository.updateStatusIfIn(updated._id, ['waiting'], 'called'), null);
  });

  it('marks only waiting or called entries as emergency', async () => {
    const updated = storedQueueEntry({ priority: 'emergency' });
    const { repository, queueFindOneAndUpdate } = setupRepository({
      markEmergencyResult: updated,
    });

    const result = await repository.markEmergencyIfEligible(updated._id);

    assert.equal(result, updated);
    const [filter, update, options] = queueFindOneAndUpdate.mock.calls[0]?.arguments ?? [];
    assert.deepEqual(filter, { _id: updated._id, status: { $in: ['waiting', 'called'] } });
    const set = (update as { $set: { priority: string; updatedAt: Date } }).$set;
    assert.equal(set.priority, 'emergency');
    assert.ok(set.updatedAt instanceof Date);
    assert.deepEqual(options, { returnDocument: 'after' });

    const missed = setupRepository({ markEmergencyResult: null });
    assert.equal(await missed.repository.markEmergencyIfEligible(updated._id), null);
  });

  it('starts serving only a called entry and maps the serving unique constraint to a conflict', async () => {
    const updated = storedQueueEntry({ status: 'serving' });
    const { repository, queueFindOneAndUpdate } = setupRepository({
      startServingResult: updated,
    });

    const result = await repository.startServing(updated._id);

    assert.deepEqual(result, { outcome: 'updated', queueEntry: updated });
    const [filter, update, options] = queueFindOneAndUpdate.mock.calls[0]?.arguments ?? [];
    assert.deepEqual(filter, { _id: updated._id, status: 'called' });
    const set = (update as { $set: { status: string; updatedAt: Date } }).$set;
    assert.equal(set.status, 'serving');
    assert.ok(set.updatedAt instanceof Date);
    assert.deepEqual(options, { returnDocument: 'after' });

    const notEligible = setupRepository({ startServingResult: null });
    assert.deepEqual(await notEligible.repository.startServing(updated._id), {
      outcome: 'not_eligible',
    });

    const servingConflict = setupRepository({
      startServingError: Object.assign(new Error('E11000 duplicate key'), {
        code: 11000,
        keyPattern: { doctorId: 1 },
      }),
    });
    assert.deepEqual(await servingConflict.repository.startServing(updated._id), {
      outcome: 'serving_conflict',
    });

    const unexpected = setupRepository({ startServingError: new Error('write failed') });
    await assert.rejects(() => unexpected.repository.startServing(updated._id), /write failed/);
  });
});
