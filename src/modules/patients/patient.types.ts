export const PATIENT_GENDERS = ['male', 'female', 'other'] as const;

export type PatientGender = (typeof PATIENT_GENDERS)[number];

export interface CreatePatientProfileInput {
  fullName: string;
  dateOfBirth: string;
  gender: PatientGender;
}

export type UpdatePatientProfileInput = Partial<CreatePatientProfileInput>;

export interface AuthenticatedPatient {
  firebaseUid: string;
  email?: string;
  phoneNumber?: string;
}

export interface PatientProfile {
  id: string;
  firebaseUid: string;
  fullName: string;
  dateOfBirth: string;
  gender: PatientGender;
  email?: string;
  phoneNumber?: string;
  createdAt: string;
  updatedAt: string;
}

export class PatientValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PatientValidationError';
  }
}

export class PatientProfileNotFoundError extends Error {
  constructor() {
    super('Patient profile not found');
    this.name = 'PatientProfileNotFoundError';
  }
}

export class DuplicatePatientProfileError extends Error {
  constructor() {
    super('Patient profile already exists');
    this.name = 'DuplicatePatientProfileError';
  }
}
