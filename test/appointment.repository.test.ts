import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';
import { ObjectId, type Db } from 'mongodb';
import {
  APPOINTMENTS_COLLECTION,
  MongoAppointmentRepository,
  type AppointmentDocument,
} from '../src/modules/appointments/appointment.repository.js';
import { DOCTORS_COLLECTION } from '../src/modules/doctors/doctor.repository.js';

const patientId = new ObjectId('64b7f0c2a1b2c3d4e5f60718');
const doctorId = new ObjectId('64b7f0c2a1b2c3d4e5f60719');
const scheduledAt = new Date('2027-01-10T10:00:00.000Z');

function storedAppointment(overrides: Partial<AppointmentDocument> = {}): AppointmentDocument {
  return {
    _id: new ObjectId('64b7f0c2a1b2c3d4e5f60720'),
    patientId,
    doctorId,
    scheduledAt,
    durationMinutes: 30,
    status: 'booked',
    createdAt: new Date('2026-12-27T10:00:00.000Z'),
    updatedAt: new Date('2026-12-27T10:00:00.000Z'),
    ...overrides,
  };
}

interface FakeOptions {
  doctor?: unknown;
  overlappingAppointment?: unknown | ((filter: unknown) => unknown);
  listResult?: AppointmentDocument[];
  findByIdResult?: AppointmentDocument | null;
  findOneAndUpdateResult?: AppointmentDocument | null;
}

function matchesOverlapFilter(filter: unknown, appointment: AppointmentDocument): boolean {
  const query = filter as {
    doctorId?: ObjectId;
    status?: string;
    scheduledAt?: { $lt?: Date };
    $expr?: { $gt?: [unknown, Date] };
  };

  if (query.doctorId && !query.doctorId.equals(appointment.doctorId)) return false;
  if (query.status !== undefined && appointment.status !== query.status) return false;
  if (
    query.scheduledAt?.$lt &&
    !(appointment.scheduledAt.getTime() < query.scheduledAt.$lt.getTime())
  ) {
    return false;
  }
  if (query.$expr) {
    const gt = query.$expr.$gt;
    assert.ok(Array.isArray(gt), 'expected $expr.$gt array');
    const [endExpression, newStart] = gt;
    assert.ok(newStart instanceof Date, 'expected candidate scheduledAt in $expr');
    const add = endExpression as {
      $add?: [string, { $multiply?: [string, number] }];
    };
    assert.equal(add.$add?.[0], '$scheduledAt');
    assert.equal(add.$add?.[1].$multiply?.[0], '$durationMinutes');
    const multiplier = add.$add?.[1].$multiply?.[1];
    assert.equal(typeof multiplier, 'number');
    const existingEnd =
      appointment.scheduledAt.getTime() + appointment.durationMinutes * (multiplier ?? 0);
    return existingEnd > newStart.getTime();
  }
  return true;
}

function setupRepository(options: FakeOptions = {}) {
  const createIndex = mock.fn(async (_key: unknown, _options?: unknown) => 'index');

  const appointmentFindOne = mock.fn(
    async (filter: unknown, _options?: unknown) => {
      if (typeof options.overlappingAppointment === 'function') {
        return options.overlappingAppointment(filter);
      }
      return options.overlappingAppointment ?? null;
    },
  );
  const insertOne = mock.fn(async (_document: AppointmentDocument, _options?: unknown) => ({
    acknowledged: true,
    insertedId: _document._id,
  }));

  const listResult = options.listResult ?? [];
  const toArray = mock.fn(async () => listResult);
  const sort = mock.fn((_spec: Record<string, unknown>) => ({ toArray }));
  const find = mock.fn((_filter: unknown) => ({ sort }));

  const collectionFindOneAndUpdate = mock.fn(
    async (_filter: unknown, _update: unknown, _options?: unknown) =>
      options.findOneAndUpdateResult ?? null,
  );

  const doctorFindOneAndUpdate = mock.fn(
    async (_filter: unknown, _update: unknown, _options?: unknown) =>
      options.doctor !== undefined
        ? options.doctor
        : {
            _id: doctorId,
            availabilityStatus: 'active',
            consultationDurationMinutes: 30,
          },
  );

  const session = {
    withTransaction: mock.fn(async (callback: () => Promise<void>) => {
      await callback();
    }),
    endSession: mock.fn(async () => undefined),
  };

  const appointmentsCollection = {
    createIndex,
    findOne: appointmentFindOne,
    insertOne,
    findOneAndUpdate: collectionFindOneAndUpdate,
    find,
  };
  const doctorsCollection = {
    findOneAndUpdate: doctorFindOneAndUpdate,
  };

  const collection = mock.fn((name: string) =>
    name === APPOINTMENTS_COLLECTION ? appointmentsCollection : doctorsCollection,
  );
  const startSession = mock.fn(() => session);
  const db = { collection, client: { startSession } } as unknown as Db;
  const repository = new MongoAppointmentRepository(db);

  return {
    repository,
    createIndex,
    appointmentFindOne,
    insertOne,
    collectionFindOneAndUpdate,
    doctorFindOneAndUpdate,
    find,
    sort,
    toArray,
    session,
  };
}

describe('MongoAppointmentRepository', () => {
  it('creates the doctor/status/scheduledAt and patient/scheduledAt indexes', async () => {
    const { repository, createIndex, doctorFindOneAndUpdate } = setupRepository();

    await repository.ensureIndexes();

    assert.equal(createIndex.mock.callCount(), 2);
    const calls = createIndex.mock.calls.map(
      (call) => call.arguments as [Record<string, number>, { name: string }],
    );
    assert.deepEqual(
      calls.map(([key, options]) => ({ key, name: options.name })).sort((a, b) => a.name.localeCompare(b.name)),
      [
        { key: { doctorId: 1, status: 1, scheduledAt: 1 }, name: 'doctor_status_scheduledAt' },
        { key: { patientId: 1, scheduledAt: 1 }, name: 'patient_scheduledAt' },
      ],
    );
    assert.equal(doctorFindOneAndUpdate.mock.callCount(), 0);
  });

  it('books an active doctor transactionally, snapshots duration and writes the lock', async () => {
    const { repository, appointmentFindOne, insertOne, doctorFindOneAndUpdate, session } =
      setupRepository();

    const result = await repository.createBooking({ patientId, doctorId, scheduledAt });

    assert.equal(result.outcome, 'created');
    if (result.outcome !== 'created') return;

    const appointment = result.appointment;
    assert.ok(appointment._id instanceof ObjectId);
    assert.ok(appointment.patientId.equals(patientId));
    assert.ok(appointment.doctorId.equals(doctorId));
    assert.equal(appointment.scheduledAt.toISOString(), scheduledAt.toISOString());
    assert.equal(appointment.durationMinutes, 30);
    assert.equal(appointment.status, 'booked');
    assert.ok(appointment.createdAt instanceof Date);
    assert.ok(appointment.updatedAt instanceof Date);

    assert.equal(session.withTransaction.mock.callCount(), 1);
    assert.equal(session.endSession.mock.callCount(), 1);

    const [doctorFilter, doctorUpdate, doctorOptions] = doctorFindOneAndUpdate.mock.calls[0]?.arguments ?? [];
    assert.deepEqual(doctorFilter, { _id: doctorId });
    assert.deepEqual(doctorUpdate, { $inc: { bookingVersion: 1 } });
    assert.equal((doctorOptions as { returnDocument?: string; session?: unknown }).returnDocument, 'after');
    assert.equal((doctorOptions as { session?: unknown }).session, session);

    const [overlapFilter, overlapOptions] = appointmentFindOne.mock.calls[0]?.arguments ?? [];
    const filter = overlapFilter as {
      doctorId: ObjectId;
      status: string;
      scheduledAt: { $lt: Date };
      $expr: unknown;
    };
    assert.ok(filter.doctorId.equals(doctorId));
    assert.equal(filter.status, 'booked');
    assert.deepEqual(filter.scheduledAt, { $lt: new Date('2027-01-10T10:30:00.000Z') });
    assert.ok(filter.$expr, 'expected overlap query to use $expr for existing end time');
    assert.equal((overlapOptions as { session?: unknown }).session, session);

    assert.equal(insertOne.mock.callCount(), 1);
    assert.equal(insertOne.mock.calls[0]?.arguments[0], appointment);
    assert.deepEqual(insertOne.mock.calls[0]?.arguments[1], { session });
  });

  it('returns doctor_not_found when the doctor does not exist', async () => {
    const { repository, appointmentFindOne, insertOne, doctorFindOneAndUpdate, session } =
      setupRepository({ doctor: null });

    const result = await repository.createBooking({ patientId, doctorId, scheduledAt });

    assert.deepEqual(result, { outcome: 'doctor_not_found' });
    assert.equal(doctorFindOneAndUpdate.mock.callCount(), 1);
    assert.equal(appointmentFindOne.mock.callCount(), 0);
    assert.equal(insertOne.mock.callCount(), 0);
    assert.equal(session.endSession.mock.callCount(), 1);
  });

  it('returns doctor_inactive without checking slots or inserting', async () => {
    const { repository, appointmentFindOne, insertOne } = setupRepository({
      doctor: {
        _id: doctorId,
        availabilityStatus: 'inactive',
        consultationDurationMinutes: 30,
      },
    });

    const result = await repository.createBooking({ patientId, doctorId, scheduledAt });

    assert.deepEqual(result, { outcome: 'doctor_inactive' });
    assert.equal(appointmentFindOne.mock.callCount(), 0);
    assert.equal(insertOne.mock.callCount(), 0);
  });

  it('returns conflict when a booked appointment overlaps and does not insert', async () => {
    const { repository, appointmentFindOne, insertOne } = setupRepository({
      overlappingAppointment: storedAppointment({
        scheduledAt: new Date('2027-01-10T10:15:00.000Z'),
      }),
    });

    const result = await repository.createBooking({ patientId, doctorId, scheduledAt });

    assert.deepEqual(result, { outcome: 'conflict' });
    assert.equal(appointmentFindOne.mock.callCount(), 1);
    assert.equal(insertOne.mock.callCount(), 0);
  });

  it('only queries booked appointments so cancelled slots do not block', async () => {
    const { repository, appointmentFindOne } = setupRepository({
      overlappingAppointment: null,
    });

    const result = await repository.createBooking({ patientId, doctorId, scheduledAt });

    assert.equal(result.outcome, 'created');
    const filter = appointmentFindOne.mock.calls[0]?.arguments[0] as { status?: string };
    assert.equal(filter.status, 'booked');
    assert.notEqual(filter.status, 'cancelled');
  });

  it('does not treat cancelled or adjacent booked appointments as overlaps', async () => {
    const existing = [
      storedAppointment({
        _id: new ObjectId('64b7f0c2a1b2c3d4e5f60730'),
        status: 'cancelled',
        scheduledAt: new Date('2027-01-10T10:15:00.000Z'),
      }),
      storedAppointment({
        _id: new ObjectId('64b7f0c2a1b2c3d4e5f60731'),
        status: 'booked',
        scheduledAt: new Date('2027-01-10T09:30:00.000Z'),
        durationMinutes: 30,
      }),
      storedAppointment({
        _id: new ObjectId('64b7f0c2a1b2c3d4e5f60732'),
        status: 'booked',
        scheduledAt: new Date('2027-01-10T10:30:00.000Z'),
        durationMinutes: 30,
      }),
    ];
    const { repository, insertOne } = setupRepository({
      overlappingAppointment: (filter: unknown) =>
        existing.find((appointment) => matchesOverlapFilter(filter, appointment)) ?? null,
    });

    const result = await repository.createBooking({
      patientId,
      doctorId,
      scheduledAt: new Date('2027-01-10T10:00:00.000Z'),
    });

    assert.equal(result.outcome, 'created');
    assert.equal(insertOne.mock.callCount(), 1);
  });

  it('detects overlapping booked appointments using both the existing and new durations', async () => {
    const existing = [
      storedAppointment({
        _id: new ObjectId('64b7f0c2a1b2c3d4e5f60733'),
        status: 'booked',
        scheduledAt: new Date('2027-01-10T10:20:00.000Z'),
        durationMinutes: 45,
      }),
    ];
    const { repository, insertOne } = setupRepository({
      overlappingAppointment: (filter: unknown) =>
        existing.find((appointment) => matchesOverlapFilter(filter, appointment)) ?? null,
    });

    const result = await repository.createBooking({
      patientId,
      doctorId,
      scheduledAt: new Date('2027-01-10T10:00:00.000Z'),
    });

    assert.deepEqual(result, { outcome: 'conflict' });
    assert.equal(insertOne.mock.callCount(), 0);
  });

  it('uses the doctor consultation duration when checking the new appointment end', async () => {
    const existing = [
      storedAppointment({
        _id: new ObjectId('64b7f0c2a1b2c3d4e5f60734'),
        status: 'booked',
        scheduledAt: new Date('2027-01-10T10:45:00.000Z'),
        durationMinutes: 15,
      }),
    ];
    const { repository, insertOne } = setupRepository({
      doctor: {
        _id: doctorId,
        availabilityStatus: 'active',
        consultationDurationMinutes: 60,
      },
      overlappingAppointment: (filter: unknown) =>
        existing.find((appointment) => matchesOverlapFilter(filter, appointment)) ?? null,
    });

    const result = await repository.createBooking({
      patientId,
      doctorId,
      scheduledAt: new Date('2027-01-10T10:00:00.000Z'),
    });

    assert.deepEqual(result, { outcome: 'conflict' });
    assert.equal(insertOne.mock.callCount(), 0);
  });

  it('always ends the session when the transaction throws', async () => {
    const { repository, doctorFindOneAndUpdate, session } = setupRepository();
    doctorFindOneAndUpdate.mock.mockImplementation(async () => {
      throw new Error('transaction failed');
    });

    await assert.rejects(
      () => repository.createBooking({ patientId, doctorId, scheduledAt }),
      /transaction failed/,
    );
    assert.equal(session.endSession.mock.callCount(), 1);
  });

  it('lists a patient appointments sorted by scheduledAt and createdAt', async () => {
    const list = [storedAppointment()];
    const { repository, find, sort, toArray } = setupRepository({ listResult: list });

    const result = await repository.findByPatientId(patientId);

    assert.deepEqual(result, list);
    assert.deepEqual(find.mock.calls[0]?.arguments[0], { patientId });
    assert.deepEqual(sort.mock.calls[0]?.arguments[0], { scheduledAt: 1, createdAt: 1 });
    assert.equal(toArray.mock.callCount(), 1);
  });

  it('lists all appointments sorted by scheduledAt and createdAt', async () => {
    const list = [storedAppointment()];
    const { repository, find, sort } = setupRepository({ listResult: list });

    const result = await repository.findAll();

    assert.deepEqual(result, list);
    assert.deepEqual(find.mock.calls[0]?.arguments[0], {});
    assert.deepEqual(sort.mock.calls[0]?.arguments[0], { scheduledAt: 1, createdAt: 1 });
  });

  it('finds an appointment by id', async () => {
    const appointment = storedAppointment();
    const { repository, appointmentFindOne } = setupRepository({
      overlappingAppointment: appointment,
    });

    const result = await repository.findById(appointment._id);

    assert.equal(result, appointment);
    assert.deepEqual(appointmentFindOne.mock.calls[0]?.arguments[0], { _id: appointment._id });
  });

  it('updates status only when the appointment is currently booked', async () => {
    const updated = storedAppointment({ status: 'cancelled' });
    const { repository, collectionFindOneAndUpdate } = setupRepository({
      findOneAndUpdateResult: updated,
    });
    const id = updated._id;

    const result = await repository.updateStatusIfBooked(id, 'cancelled');

    assert.equal(result, updated);
    const [filter, update, options] = collectionFindOneAndUpdate.mock.calls[0]?.arguments ?? [];
    assert.deepEqual(filter, { _id: id, status: 'booked' });
    const set = (update as { $set: { status: string; updatedAt: Date } }).$set;
    assert.equal(set.status, 'cancelled');
    assert.ok(set.updatedAt instanceof Date);
    assert.deepEqual(options, { returnDocument: 'after' });
  });

  it('returns null when a conditional status update does not match', async () => {
    const { repository } = setupRepository({ findOneAndUpdateResult: null });

    const result = await repository.updateStatusIfBooked(new ObjectId(), 'completed');

    assert.equal(result, null);
  });
});
