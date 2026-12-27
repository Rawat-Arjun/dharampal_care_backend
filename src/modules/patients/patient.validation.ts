import { PATIENT_GENDERS, PatientValidationError } from './patient.types.js';

const profileProperties = {
  fullName: { type: 'string', minLength: 2, maxLength: 100, pattern: '\\S' },
  dateOfBirth: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
  gender: { type: 'string', enum: [...PATIENT_GENDERS] },
};

export const createPatientProfileSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['fullName', 'dateOfBirth', 'gender'],
    properties: profileProperties,
  },
};

export const updatePatientProfileSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    minProperties: 1,
    properties: profileProperties,
  },
};

export function normalizeFullName(value: string): string {
  const normalized = value.trim().replace(/\s+/g, ' ');

  if (normalized.length < 2 || normalized.length > 100) {
    throw new PatientValidationError('fullName must be between 2 and 100 characters.');
  }

  return normalized;
}

export function validateDateOfBirth(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    throw new PatientValidationError('dateOfBirth must be in YYYY-MM-DD format.');
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new PatientValidationError('dateOfBirth must be a valid calendar date.');
  }

  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  if (date.getTime() > todayUtc) {
    throw new PatientValidationError('dateOfBirth cannot be in the future.');
  }

  return value;
}
