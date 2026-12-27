import {
  AppointmentValidationError,
  STAFF_UPDATABLE_APPOINTMENT_STATUSES,
  type StaffAppointmentStatus,
} from './appointment.types.js';

const objectIdPattern = '^[a-fA-F0-9]{24}$';
const isoTimestampPattern =
  '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}(?::\\d{2}(?:\\.\\d+)?)?(?:Z|[+-]\\d{2}:\\d{2})$';

const appointmentIdParamsSchema = {
  type: 'object',
  required: ['id'],
  additionalProperties: false,
  properties: {
    id: { type: 'string', pattern: objectIdPattern },
  },
};

export const createAppointmentSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['doctorId', 'scheduledAt'],
    properties: {
      doctorId: { type: 'string', pattern: objectIdPattern },
      scheduledAt: { type: 'string', pattern: isoTimestampPattern },
    },
  },
};

export const appointmentIdSchema = {
  params: appointmentIdParamsSchema,
};

export const updateAppointmentStatusSchema = {
  params: appointmentIdParamsSchema,
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['status'],
    properties: {
      status: { type: 'string', enum: [...STAFF_UPDATABLE_APPOINTMENT_STATUSES] },
    },
  },
};

const ISO_TIMESTAMP_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * Parses an ISO 8601 timestamp that includes a timezone (Z or ±HH:MM).
 * The result is a UTC Date; invalid calendar values and non-future times are rejected.
 */
export function parseAppointmentTime(value: string, now: Date): Date {
  const match = ISO_TIMESTAMP_REGEX.exec(value);
  if (!match) {
    throw new AppointmentValidationError(
      'scheduledAt must be a valid ISO 8601 timestamp with a timezone offset.',
    );
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hours = Number(match[4]);
  const minutes = Number(match[5]);
  const seconds = Number(match[6] ?? '0');
  const fraction = match[7] ?? '';
  const timezone = match[8] ?? '';

  const calendar = new Date(0);
  calendar.setUTCHours(0, 0, 0, 0);
  calendar.setUTCFullYear(year, month - 1, day);
  if (
    calendar.getUTCFullYear() !== year ||
    calendar.getUTCMonth() !== month - 1 ||
    calendar.getUTCDate() !== day
  ) {
    throw new AppointmentValidationError('scheduledAt must be a valid calendar date.');
  }

  if (hours > 23 || minutes > 59 || seconds > 59) {
    throw new AppointmentValidationError('scheduledAt must be a valid time.');
  }

  let offsetMinutesTotal = 0;
  let offsetSign = 0;
  if (timezone !== 'Z') {
    const offsetHours = Number(timezone.slice(1, 3));
    const offsetMinutes = Number(timezone.slice(4, 6));
    if (offsetHours > 23 || offsetMinutes > 59) {
      throw new AppointmentValidationError('scheduledAt has an invalid timezone offset.');
    }
    offsetMinutesTotal = offsetHours * 60 + offsetMinutes;
    offsetSign = timezone.startsWith('+') ? 1 : -1;
  }

  const milliseconds = fraction ? Number(fraction.slice(0, 3).padEnd(3, '0')) : 0;
  const localAsUtc = new Date(0);
  localAsUtc.setUTCFullYear(year, month - 1, day);
  localAsUtc.setUTCHours(hours, minutes, seconds, milliseconds);
  const utcTime = localAsUtc.getTime() - offsetSign * offsetMinutesTotal * 60_000;
  const parsed = new Date(utcTime);

  if (Number.isNaN(parsed.getTime())) {
    throw new AppointmentValidationError('scheduledAt must be a valid ISO 8601 timestamp.');
  }
  if (parsed.getTime() <= now.getTime()) {
    throw new AppointmentValidationError('scheduledAt must be in the future.');
  }

  return parsed;
}

export function validateStaffAppointmentStatus(value: string): StaffAppointmentStatus {
  if (!STAFF_UPDATABLE_APPOINTMENT_STATUSES.includes(value as StaffAppointmentStatus)) {
    throw new AppointmentValidationError(
      `status must be one of: ${STAFF_UPDATABLE_APPOINTMENT_STATUSES.join(', ')}.`,
    );
  }
  return value as StaffAppointmentStatus;
}
