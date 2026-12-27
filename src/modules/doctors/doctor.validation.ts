import {
  DOCTOR_AVAILABILITY_STATUSES,
  DoctorValidationError,
  type DoctorAvailabilityStatus,
} from './doctor.types.js';

const doctorProperties = {
  fullName: { type: 'string', minLength: 2, maxLength: 100, pattern: '\\S' },
  specialization: { type: 'string', minLength: 2, maxLength: 100, pattern: '\\S' },
  consultationDurationMinutes: { type: 'integer', minimum: 5, maximum: 240 },
  availabilityStatus: { type: 'string', enum: [...DOCTOR_AVAILABILITY_STATUSES] },
};

const doctorIdParamsSchema = {
  type: 'object',
  required: ['id'],
  additionalProperties: false,
  properties: {
    id: { type: 'string', pattern: '^[a-fA-F0-9]{24}$' },
  },
};

export const getDoctorSchema = {
  params: doctorIdParamsSchema,
};

export const createDoctorSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['fullName', 'specialization', 'consultationDurationMinutes'],
    properties: doctorProperties,
  },
};

export const updateDoctorSchema = {
  params: doctorIdParamsSchema,
  body: {
    type: 'object',
    additionalProperties: false,
    minProperties: 1,
    properties: doctorProperties,
  },
};

function normalizeText(value: string, field: 'fullName' | 'specialization'): string {
  const normalized = value.trim().replace(/\s+/g, ' ');
  if (normalized.length < 2 || normalized.length > 100) {
    throw new DoctorValidationError(`${field} must be between 2 and 100 characters.`);
  }
  return normalized;
}

export function normalizeFullName(value: string): string {
  return normalizeText(value, 'fullName');
}

export function normalizeSpecialization(value: string): string {
  return normalizeText(value, 'specialization');
}

export function validateConsultationDuration(value: number): number {
  if (!Number.isInteger(value) || value < 5 || value > 240) {
    throw new DoctorValidationError(
      'consultationDurationMinutes must be an integer between 5 and 240.',
    );
  }
  return value;
}

export function validateAvailabilityStatus(value: string): DoctorAvailabilityStatus {
  if (!DOCTOR_AVAILABILITY_STATUSES.includes(value as DoctorAvailabilityStatus)) {
    throw new DoctorValidationError(
      `availabilityStatus must be one of: ${DOCTOR_AVAILABILITY_STATUSES.join(', ')}.`,
    );
  }
  return value as DoctorAvailabilityStatus;
}
