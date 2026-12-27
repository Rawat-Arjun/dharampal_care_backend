import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';
import { ObjectId } from 'mongodb';
import type {
  DoctorDocument,
  DoctorDocumentUpdate,
  DoctorRepository,
  NewDoctorDocument,
} from '../src/modules/doctors/doctor.repository.js';
import { DoctorManagementService } from '../src/modules/doctors/doctor.service.js';
import {
  DoctorNotFoundError,
  DoctorValidationError,
  DuplicateDoctorError,
} from '../src/modules/doctors/doctor.types.js';

const doctorId = new ObjectId('64b7f0c2a1b2c3d4e5f60718');
const createdAt = new Date('2026-12-27T10:00:00.000Z');

function storedDoctor(overrides: Partial<DoctorDocument> = {}): DoctorDocument {
  return {
    _id: doctorId,
    fullName: 'Dr. Ramesh Kumar',
    specialization: 'Cardiology',
    consultationDurationMinutes: 20,
    availabilityStatus: 'active',
    createdAt,
    updatedAt: createdAt,
    ...overrides,
  };
}

function setupRepository() {
  const ensureIndexes = mock.fn(async (): Promise<void> => undefined);
  const findActive = mock.fn(async (): Promise<DoctorDocument[]> => []);
  const findById = mock.fn(async (_id: ObjectId): Promise<DoctorDocument | null> => null);
  const create = mock.fn(
    async (document: NewDoctorDocument): Promise<DoctorDocument> => ({
      _id: new ObjectId('64b7f0c2a1b2c3d4e5f60719'),
      ...document,
    }),
  );
  const updateById = mock.fn(
    async (_id: ObjectId, _update: DoctorDocumentUpdate): Promise<DoctorDocument | null> => null,
  );
  const repository: DoctorRepository = { ensureIndexes, findActive, findById, create, updateById };

  return { repository, ensureIndexes, findActive, findById, create, updateById };
}

const validCreateInput = {
  fullName: 'Dr. Ramesh Kumar',
  specialization: 'Cardiology',
  consultationDurationMinutes: 20,
};

describe('DoctorManagementService', () => {
  it('creates a doctor with normalized fields and active status by default', async () => {
    const { repository, create } = setupRepository();
    const service = new DoctorManagementService(repository);

    const doctor = await service.createDoctor({
      fullName: '  Dr.  Ramesh   Kumar ',
      specialization: '  Cardiology  ',
      consultationDurationMinutes: 20,
    });

    assert.equal(create.mock.callCount(), 1);
    const stored = create.mock.calls[0]?.arguments[0];
    assert.equal(stored?.fullName, 'Dr. Ramesh Kumar');
    assert.equal(stored?.specialization, 'Cardiology');
    assert.equal(stored?.consultationDurationMinutes, 20);
    assert.equal(stored?.availabilityStatus, 'active');
    assert.ok(stored?.createdAt instanceof Date);
    assert.equal(stored?.updatedAt, stored?.createdAt);

    assert.equal(doctor.id, '64b7f0c2a1b2c3d4e5f60719');
    assert.equal(doctor.fullName, 'Dr. Ramesh Kumar');
    assert.equal(doctor.availabilityStatus, 'active');
    assert.ok(!Number.isNaN(Date.parse(doctor.createdAt)));
  });

  it('creates an inactive doctor when requested', async () => {
    const { repository, create } = setupRepository();
    const service = new DoctorManagementService(repository);

    const doctor = await service.createDoctor({
      ...validCreateInput,
      availabilityStatus: 'inactive',
    });

    assert.equal(create.mock.calls[0]?.arguments[0]?.availabilityStatus, 'inactive');
    assert.equal(doctor.availabilityStatus, 'inactive');
  });

  it('maps duplicate key errors to DuplicateDoctorError on create', async () => {
    const { repository, create } = setupRepository();
    create.mock.mockImplementation(async () => {
      throw Object.assign(new Error('E11000 duplicate key error'), { code: 11000 });
    });
    const service = new DoctorManagementService(repository);

    await assert.rejects(() => service.createDoctor(validCreateInput), DuplicateDoctorError);
  });

  it('rejects invalid create fields', async () => {
    const { repository, create } = setupRepository();
    const service = new DoctorManagementService(repository);

    for (const input of [
      { ...validCreateInput, fullName: 'A' },
      { ...validCreateInput, fullName: '   ' },
      { ...validCreateInput, specialization: 'x' },
      { ...validCreateInput, specialization: '  ' },
      { ...validCreateInput, consultationDurationMinutes: 4 },
      { ...validCreateInput, consultationDurationMinutes: 241 },
      { ...validCreateInput, consultationDurationMinutes: 20.5 },
      { ...validCreateInput, consultationDurationMinutes: Number.NaN },
      { ...validCreateInput, availabilityStatus: 'on_leave' as never },
    ]) {
      await assert.rejects(
        () => service.createDoctor(input),
        DoctorValidationError,
        `expected validation error for ${JSON.stringify(input)}`,
      );
    }

    assert.equal(create.mock.callCount(), 0);
  });

  it('lists active doctors from the repository', async () => {
    const { repository, findActive } = setupRepository();
    findActive.mock.mockImplementation(async () => [storedDoctor()]);
    const service = new DoctorManagementService(repository);

    const doctors = await service.listActiveDoctors();

    assert.equal(findActive.mock.callCount(), 1);
    assert.equal(doctors.length, 1);
    assert.deepEqual(doctors[0], {
      id: doctorId.toHexString(),
      fullName: 'Dr. Ramesh Kumar',
      specialization: 'Cardiology',
      consultationDurationMinutes: 20,
      availabilityStatus: 'active',
      createdAt: createdAt.toISOString(),
      updatedAt: createdAt.toISOString(),
    });
  });

  it('gets a doctor by id and rejects invalid or missing ids', async () => {
    const { repository, findById } = setupRepository();
    findById.mock.mockImplementation(async (id: ObjectId) =>
      id.equals(doctorId) ? storedDoctor() : null,
    );
    const service = new DoctorManagementService(repository);

    const doctor = await service.getDoctorById(doctorId.toHexString());
    assert.equal(doctor.id, doctorId.toHexString());
    assert.equal(findById.mock.callCount(), 1);

    await assert.rejects(() => service.getDoctorById('not-an-id'), DoctorValidationError);
    await assert.rejects(
      () => service.getDoctorById('64b7f0c2a1b2c3d4e5f60719'),
      DoctorNotFoundError,
    );
    assert.equal(findById.mock.callCount(), 2);
  });

  it('updates only supplied fields and sets updatedAt', async () => {
    const { repository, updateById } = setupRepository();
    updateById.mock.mockImplementation(async (id, update) =>
      storedDoctor({
        _id: id,
        ...update,
        fullName: update.fullName ?? 'Dr. Ramesh Kumar',
        specialization: update.specialization ?? 'Cardiology',
        consultationDurationMinutes: update.consultationDurationMinutes ?? 20,
        availabilityStatus: update.availabilityStatus ?? 'active',
      }),
    );
    const service = new DoctorManagementService(repository);

    const doctor = await service.updateDoctor(doctorId.toHexString(), {
      fullName: '  Dr.  Suresh   Rao ',
      availabilityStatus: 'inactive',
    });

    assert.equal(updateById.mock.callCount(), 1);
    const [idArg, update] = updateById.mock.calls[0]?.arguments ?? [];
    assert.ok(idArg?.equals(doctorId));
    assert.equal(update?.fullName, 'Dr. Suresh Rao');
    assert.equal(update?.availabilityStatus, 'inactive');
    assert.equal('specialization' in (update ?? {}), false);
    assert.equal('consultationDurationMinutes' in (update ?? {}), false);
    assert.ok(update?.updatedAt instanceof Date);

    assert.equal(doctor.fullName, 'Dr. Suresh Rao');
    assert.equal(doctor.availabilityStatus, 'inactive');
    assert.equal(doctor.specialization, 'Cardiology');
    assert.equal(doctor.updatedAt, update?.updatedAt.toISOString());
  });

  it('rejects empty or invalid updates before hitting the repository', async () => {
    const { repository, updateById } = setupRepository();
    const service = new DoctorManagementService(repository);

    for (const [id, input] of [
      [doctorId.toHexString(), {}],
      [doctorId.toHexString(), { fullName: 'A' }],
      [doctorId.toHexString(), { specialization: '' }],
      [doctorId.toHexString(), { consultationDurationMinutes: 500 }],
      [doctorId.toHexString(), { availabilityStatus: 'busy' as never }],
      ['invalid-id', { fullName: 'Dr. Updated' }],
    ] as const) {
      await assert.rejects(
        () => service.updateDoctor(id, input),
        DoctorValidationError,
        `expected validation error for ${id} ${JSON.stringify(input)}`,
      );
    }

    assert.equal(updateById.mock.callCount(), 0);
  });

  it('returns DoctorNotFoundError for missing doctors and DuplicateDoctorError for conflicts', async () => {
    const { repository, updateById } = setupRepository();
    const service = new DoctorManagementService(repository);

    await assert.rejects(
      () => service.updateDoctor(doctorId.toHexString(), { fullName: 'Dr. Missing' }),
      DoctorNotFoundError,
    );

    updateById.mock.mockImplementation(async () => {
      throw Object.assign(new Error('E11000 duplicate key error'), { code: 11000 });
    });

    await assert.rejects(
      () => service.updateDoctor(doctorId.toHexString(), { fullName: 'Dr. Existing' }),
      DuplicateDoctorError,
    );
  });
});
