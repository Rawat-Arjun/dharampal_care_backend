import { ObjectId } from 'mongodb';
import { isDuplicateKeyError } from '../../config/database.js';
import type {
  DoctorDocument,
  DoctorDocumentUpdate,
  DoctorRepository,
} from './doctor.repository.js';
import {
  DoctorNotFoundError,
  DoctorValidationError,
  DuplicateDoctorError,
  type CreateDoctorInput,
  type Doctor,
  type UpdateDoctorInput,
} from './doctor.types.js';
import {
  normalizeFullName,
  normalizeSpecialization,
  validateAvailabilityStatus,
  validateConsultationDuration,
} from './doctor.validation.js';

export interface DoctorService {
  listActiveDoctors(): Promise<Doctor[]>;
  getDoctorById(id: string): Promise<Doctor>;
  createDoctor(input: CreateDoctorInput): Promise<Doctor>;
  updateDoctor(id: string, input: UpdateDoctorInput): Promise<Doctor>;
}

function parseDoctorId(id: string): ObjectId {
  if (!/^[a-fA-F0-9]{24}$/.test(id)) {
    throw new DoctorValidationError('Invalid doctor id.');
  }
  return new ObjectId(id);
}

function toDoctor(document: DoctorDocument): Doctor {
  return {
    id: document._id.toHexString(),
    fullName: document.fullName,
    specialization: document.specialization,
    consultationDurationMinutes: document.consultationDurationMinutes,
    availabilityStatus: document.availabilityStatus,
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
  };
}

export class DoctorManagementService implements DoctorService {
  constructor(private readonly repository: DoctorRepository) {}

  async listActiveDoctors(): Promise<Doctor[]> {
    const documents = await this.repository.findActive();
    return documents.map(toDoctor);
  }

  async getDoctorById(id: string): Promise<Doctor> {
    const document = await this.repository.findById(parseDoctorId(id));
    if (!document) {
      throw new DoctorNotFoundError();
    }
    return toDoctor(document);
  }

  async createDoctor(input: CreateDoctorInput): Promise<Doctor> {
    const now = new Date();
    const document = {
      fullName: normalizeFullName(input.fullName),
      specialization: normalizeSpecialization(input.specialization),
      consultationDurationMinutes: validateConsultationDuration(input.consultationDurationMinutes),
      availabilityStatus: validateAvailabilityStatus(input.availabilityStatus ?? 'active'),
      createdAt: now,
      updatedAt: now,
    };

    try {
      const created = await this.repository.create(document);
      return toDoctor(created);
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw new DuplicateDoctorError();
      }
      throw error;
    }
  }

  async updateDoctor(id: string, input: UpdateDoctorInput): Promise<Doctor> {
    if (
      input.fullName === undefined &&
      input.specialization === undefined &&
      input.consultationDurationMinutes === undefined &&
      input.availabilityStatus === undefined
    ) {
      throw new DoctorValidationError(
        'At least one of fullName, specialization, consultationDurationMinutes or availabilityStatus must be provided.',
      );
    }

    const objectId = parseDoctorId(id);
    const update: DoctorDocumentUpdate = { updatedAt: new Date() };
    if (input.fullName !== undefined) update.fullName = normalizeFullName(input.fullName);
    if (input.specialization !== undefined) {
      update.specialization = normalizeSpecialization(input.specialization);
    }
    if (input.consultationDurationMinutes !== undefined) {
      update.consultationDurationMinutes = validateConsultationDuration(
        input.consultationDurationMinutes,
      );
    }
    if (input.availabilityStatus !== undefined) {
      update.availabilityStatus = validateAvailabilityStatus(input.availabilityStatus);
    }

    try {
      const updated = await this.repository.updateById(objectId, update);
      if (!updated) {
        throw new DoctorNotFoundError();
      }
      return toDoctor(updated);
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw new DuplicateDoctorError();
      }
      throw error;
    }
  }
}
