export const DOCTOR_AVAILABILITY_STATUSES = ['active', 'inactive'] as const;

export type DoctorAvailabilityStatus = (typeof DOCTOR_AVAILABILITY_STATUSES)[number];

export interface CreateDoctorInput {
  fullName: string;
  specialization: string;
  consultationDurationMinutes: number;
  availabilityStatus?: DoctorAvailabilityStatus;
}

export interface UpdateDoctorInput {
  fullName?: string;
  specialization?: string;
  consultationDurationMinutes?: number;
  availabilityStatus?: DoctorAvailabilityStatus;
}

export interface Doctor {
  id: string;
  fullName: string;
  specialization: string;
  consultationDurationMinutes: number;
  availabilityStatus: DoctorAvailabilityStatus;
  createdAt: string;
  updatedAt: string;
}

export class DoctorValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DoctorValidationError';
  }
}

export class DoctorNotFoundError extends Error {
  constructor() {
    super('Doctor not found');
    this.name = 'DoctorNotFoundError';
  }
}

export class DuplicateDoctorError extends Error {
  constructor() {
    super('A doctor with this name and specialization already exists');
    this.name = 'DuplicateDoctorError';
  }
}
