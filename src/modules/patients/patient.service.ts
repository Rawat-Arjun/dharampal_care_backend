import { isDuplicateKeyError } from '../../config/database.js';
import type {
  PatientDocument,
  PatientDocumentUpdate,
  PatientRepository,
} from './patient.repository.js';
import {
  DuplicatePatientProfileError,
  PatientProfileNotFoundError,
  PatientValidationError,
  type AuthenticatedPatient,
  type CreatePatientProfileInput,
  type PatientProfile,
  type UpdatePatientProfileInput,
} from './patient.types.js';
import { normalizeFullName, validateDateOfBirth } from './patient.validation.js';

export interface PatientService {
  createProfile(
    patient: AuthenticatedPatient,
    input: CreatePatientProfileInput,
  ): Promise<PatientProfile>;
  getProfile(firebaseUid: string): Promise<PatientProfile>;
  updateProfile(
    patient: AuthenticatedPatient,
    input: UpdatePatientProfileInput,
  ): Promise<PatientProfile>;
}

function toPatientProfile(document: PatientDocument): PatientProfile {
  return {
    id: document._id.toHexString(),
    firebaseUid: document.firebaseUid,
    fullName: document.fullName,
    dateOfBirth: document.dateOfBirth,
    gender: document.gender,
    ...(document.email !== undefined && { email: document.email }),
    ...(document.phoneNumber !== undefined && { phoneNumber: document.phoneNumber }),
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
  };
}

export class PatientProfileService implements PatientService {
  constructor(private readonly repository: PatientRepository) {}

  async createProfile(
    patient: AuthenticatedPatient,
    input: CreatePatientProfileInput,
  ): Promise<PatientProfile> {
    const existing = await this.repository.findByFirebaseUid(patient.firebaseUid);
    if (existing) {
      throw new DuplicatePatientProfileError();
    }

    const now = new Date();
    const document = {
      firebaseUid: patient.firebaseUid,
      fullName: normalizeFullName(input.fullName),
      dateOfBirth: validateDateOfBirth(input.dateOfBirth),
      gender: input.gender,
      ...(patient.email ? { email: patient.email } : {}),
      ...(patient.phoneNumber ? { phoneNumber: patient.phoneNumber } : {}),
      createdAt: now,
      updatedAt: now,
    };

    try {
      const created = await this.repository.create(document);
      return toPatientProfile(created);
    } catch (error) {
      // The unique firebaseUid index also guards against concurrent creates.
      if (isDuplicateKeyError(error)) {
        throw new DuplicatePatientProfileError();
      }
      throw error;
    }
  }

  async getProfile(firebaseUid: string): Promise<PatientProfile> {
    const document = await this.repository.findByFirebaseUid(firebaseUid);
    if (!document) {
      throw new PatientProfileNotFoundError();
    }
    return toPatientProfile(document);
  }

  async updateProfile(
    patient: AuthenticatedPatient,
    input: UpdatePatientProfileInput,
  ): Promise<PatientProfile> {
    if (
      input.fullName === undefined &&
      input.dateOfBirth === undefined &&
      input.gender === undefined
    ) {
      throw new PatientValidationError(
        'At least one of fullName, dateOfBirth or gender must be provided.',
      );
    }

    const update: PatientDocumentUpdate = { updatedAt: new Date() };
    if (input.fullName !== undefined) update.fullName = normalizeFullName(input.fullName);
    if (input.dateOfBirth !== undefined) update.dateOfBirth = validateDateOfBirth(input.dateOfBirth);
    if (input.gender !== undefined) update.gender = input.gender;

    // Verified Firebase contact details are authoritative and kept in sync.
    if (patient.email) update.email = patient.email;
    if (patient.phoneNumber) update.phoneNumber = patient.phoneNumber;

    const updated = await this.repository.updateByFirebaseUid(patient.firebaseUid, update);
    if (!updated) {
      throw new PatientProfileNotFoundError();
    }
    return toPatientProfile(updated);
  }
}
