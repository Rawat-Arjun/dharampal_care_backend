import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';
import { ObjectId } from 'mongodb';
import type {
  NewPatientDocument,
  PatientDocument,
  PatientDocumentUpdate,
  PatientRepository,
} from '../src/modules/patients/patient.repository.js';
import { PatientProfileService } from '../src/modules/patients/patient.service.js';
import {
  DuplicatePatientProfileError,
  PatientProfileNotFoundError,
  PatientValidationError,
  type AuthenticatedPatient,
} from '../src/modules/patients/patient.types.js';

const patient: AuthenticatedPatient = {
  firebaseUid: 'firebase-patient-uid',
  email: 'asha@example.com',
  phoneNumber: '+919876543210',
};

const createdAt = new Date('2026-12-27T10:00:00.000Z');
const existingId = new ObjectId('64b7f0c2a1b2c3d4e5f60718');

function storedDocument(overrides: Partial<PatientDocument> = {}): PatientDocument {
  return {
    _id: existingId,
    firebaseUid: patient.firebaseUid,
    fullName: 'Asha Patient',
    dateOfBirth: '1990-05-15',
    gender: 'female',
    email: patient.email,
    phoneNumber: patient.phoneNumber,
    createdAt,
    updatedAt: createdAt,
    ...overrides,
  };
}

function setupRepository() {
  const ensureIndexes = mock.fn(async (): Promise<void> => undefined);
  const findByFirebaseUid = mock.fn(
    async (_firebaseUid: string): Promise<PatientDocument | null> => null,
  );
  const create = mock.fn(
    async (document: NewPatientDocument): Promise<PatientDocument> => ({
      _id: new ObjectId('64b7f0c2a1b2c3d4e5f60719'),
      ...document,
    }),
  );
  const updateByFirebaseUid = mock.fn(
    async (
      _firebaseUid: string,
      _update: PatientDocumentUpdate,
    ): Promise<PatientDocument | null> => null,
  );
  const repository: PatientRepository = {
    ensureIndexes,
    findByFirebaseUid,
    create,
    updateByFirebaseUid,
  };

  return { repository, ensureIndexes, findByFirebaseUid, create, updateByFirebaseUid };
}

const createInput = {
  fullName: '  Asha   Patient ',
  dateOfBirth: '1990-05-15',
  gender: 'female' as const,
};

describe('PatientProfileService', () => {
  it('creates a profile identified by the Firebase UID and verified contact details', async () => {
    const { repository, findByFirebaseUid, create } = setupRepository();
    const service = new PatientProfileService(repository);

    const profile = await service.createProfile(patient, createInput);

    assert.equal(findByFirebaseUid.mock.callCount(), 1);
    assert.deepEqual(findByFirebaseUid.mock.calls[0]?.arguments, ['firebase-patient-uid']);

    assert.equal(create.mock.callCount(), 1);
    const stored = create.mock.calls[0]?.arguments[0];
    assert.equal(stored?.firebaseUid, 'firebase-patient-uid');
    assert.equal(stored?.fullName, 'Asha Patient');
    assert.equal(stored?.dateOfBirth, '1990-05-15');
    assert.equal(stored?.gender, 'female');
    assert.equal(stored?.email, 'asha@example.com');
    assert.equal(stored?.phoneNumber, '+919876543210');

    assert.equal(profile.firebaseUid, 'firebase-patient-uid');
    assert.equal(profile.fullName, 'Asha Patient');
    assert.equal(profile.email, 'asha@example.com');
    assert.equal(profile.phoneNumber, '+919876543210');
    assert.equal(profile.id, '64b7f0c2a1b2c3d4e5f60719');
    assert.ok(!Number.isNaN(Date.parse(profile.createdAt)));
    assert.ok(!Number.isNaN(Date.parse(profile.updatedAt)));
  });

  it('omits contact fields when the verified token has no email or phone', async () => {
    const { repository, create } = setupRepository();
    const service = new PatientProfileService(repository);

    const profile = await service.createProfile({ firebaseUid: 'uid-only' }, createInput);

    const stored = create.mock.calls[0]?.arguments[0];
    assert.equal(stored?.firebaseUid, 'uid-only');
    assert.equal('email' in (stored ?? {}), false);
    assert.equal('phoneNumber' in (stored ?? {}), false);
    assert.equal('email' in profile, false);
    assert.equal('phoneNumber' in profile, false);
  });

  it('prevents duplicate profiles when a profile already exists', async () => {
    const { repository, create } = setupRepository();
    repository.findByFirebaseUid = mock.fn(async () => storedDocument());
    const service = new PatientProfileService(repository);

    await assert.rejects(() => service.createProfile(patient, createInput), DuplicatePatientProfileError);
    assert.equal(create.mock.callCount(), 0);
  });

  it('maps a unique index duplicate key error to DuplicatePatientProfileError', async () => {
    const { repository, create } = setupRepository();
    create.mock.mockImplementation(async () => {
      throw Object.assign(new Error('E11000 duplicate key error'), { code: 11000 });
    });
    const service = new PatientProfileService(repository);

    await assert.rejects(() => service.createProfile(patient, createInput), DuplicatePatientProfileError);
  });

  it('rejects invalid profile fields', async () => {
    const { repository, create } = setupRepository();
    const service = new PatientProfileService(repository);

    for (const input of [
      { ...createInput, fullName: 'A' },
      { ...createInput, fullName: '   ' },
      { ...createInput, fullName: 'x'.repeat(101) },
      { ...createInput, dateOfBirth: '1990-02-30' },
      { ...createInput, dateOfBirth: '1990-5-15' },
      { ...createInput, dateOfBirth: '2999-01-01' },
      { ...createInput, dateOfBirth: 'not-a-date' },
    ]) {
      await assert.rejects(
        () => service.createProfile(patient, input),
        PatientValidationError,
        `expected validation error for ${JSON.stringify(input)}`,
      );
    }

    assert.equal(create.mock.callCount(), 0);
  });

  it('fetches a profile or throws PatientProfileNotFoundError', async () => {
    const { repository } = setupRepository();
    repository.findByFirebaseUid = mock.fn(async (firebaseUid: string) =>
      firebaseUid === patient.firebaseUid ? storedDocument() : null,
    );
    const service = new PatientProfileService(repository);

    const profile = await service.getProfile(patient.firebaseUid);
    assert.equal(profile.id, existingId.toHexString());
    assert.equal(profile.fullName, 'Asha Patient');
    assert.equal(profile.dateOfBirth, '1990-05-15');

    await assert.rejects(() => service.getProfile('unknown-uid'), PatientProfileNotFoundError);
  });

  it('updates only allowed profile fields and syncs verified contact details', async () => {
    const { repository, updateByFirebaseUid } = setupRepository();
    updateByFirebaseUid.mock.mockImplementation(async (firebaseUid, update) =>
      storedDocument({
        firebaseUid,
        ...update,
        email: 'new-verified@example.com',
        phoneNumber: '+919111111111',
      }),
    );
    const service = new PatientProfileService(repository);

    const profile = await service.updateProfile(
      {
        firebaseUid: 'firebase-patient-uid',
        email: 'new-verified@example.com',
        phoneNumber: '+919111111111',
      },
      { fullName: ' Asha  Updated ', gender: 'other' },
    );

    assert.equal(updateByFirebaseUid.mock.callCount(), 1);
    const [uid, update] = updateByFirebaseUid.mock.calls[0]?.arguments ?? [];
    assert.equal(uid, 'firebase-patient-uid');
    assert.equal(update?.fullName, 'Asha Updated');
    assert.equal(update?.gender, 'other');
    assert.equal(update?.email, 'new-verified@example.com');
    assert.equal(update?.phoneNumber, '+919111111111');
    assert.ok(update?.updatedAt instanceof Date);
    assert.equal('firebaseUid' in (update ?? {}), false);
    assert.equal('_id' in (update ?? {}), false);

    assert.equal(profile.fullName, 'Asha Updated');
    assert.equal(profile.email, 'new-verified@example.com');
    assert.equal(profile.phoneNumber, '+919111111111');
    assert.equal(profile.updatedAt, update?.updatedAt.toISOString());
  });

  it('rejects an empty update and invalid update fields', async () => {
    const { repository, updateByFirebaseUid } = setupRepository();
    const service = new PatientProfileService(repository);

    await assert.rejects(() => service.updateProfile(patient, {}), PatientValidationError);
    await assert.rejects(
      () => service.updateProfile(patient, { dateOfBirth: '2999-12-31' }),
      PatientValidationError,
    );
    await assert.rejects(
      () => service.updateProfile(patient, { fullName: ' ' }),
      PatientValidationError,
    );
    assert.equal(updateByFirebaseUid.mock.callCount(), 0);
  });

  it('throws PatientProfileNotFoundError when updating a missing profile', async () => {
    const { repository } = setupRepository();
    const service = new PatientProfileService(repository);

    await assert.rejects(
      () => service.updateProfile(patient, { fullName: 'Asha Updated' }),
      PatientProfileNotFoundError,
    );
  });
});
