import {
  QUEUE_PRIORITIES,
  QueueValidationError,
  type QueuePriority,
} from './queue.types.js';

const objectIdPattern = '^[a-fA-F0-9]{24}$';
const queueDatePattern = '^\\d{4}-\\d{2}-\\d{2}$';
const QUEUE_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

const queueEntryIdParamsSchema = {
  type: 'object',
  required: ['id'],
  additionalProperties: false,
  properties: {
    id: { type: 'string', pattern: objectIdPattern },
  },
};

export const createQueueEntrySchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['patientId', 'doctorId'],
    properties: {
      patientId: { type: 'string', pattern: objectIdPattern },
      doctorId: { type: 'string', pattern: objectIdPattern },
      appointmentId: {
        anyOf: [
          { type: 'string', pattern: objectIdPattern },
          { type: 'null' },
        ],
      },
      queueDate: { type: 'string', pattern: queueDatePattern },
      priority: { type: 'string', enum: [...QUEUE_PRIORITIES] },
    },
  },
};

export const listQueueEntriesSchema = {
  querystring: {
    type: 'object',
    additionalProperties: false,
    properties: {
      doctorId: { type: 'string', pattern: objectIdPattern },
      date: { type: 'string', pattern: queueDatePattern },
    },
  },
};

export const queueEntryIdSchema = {
  params: queueEntryIdParamsSchema,
};

/**
 * Validates a YYYY-MM-DD queue date against the real calendar.
 * When omitted, defaults to the current UTC calendar date.
 */
export function parseQueueDate(value: string | undefined, now: Date): string {
  if (value === undefined) {
    return now.toISOString().slice(0, 10);
  }

  const match = QUEUE_DATE_REGEX.exec(value);
  if (!match) {
    throw new QueueValidationError('queueDate must be in YYYY-MM-DD format.');
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const calendar = new Date(0);
  calendar.setUTCHours(0, 0, 0, 0);
  calendar.setUTCFullYear(year, month - 1, day);

  if (
    calendar.getUTCFullYear() !== year ||
    calendar.getUTCMonth() !== month - 1 ||
    calendar.getUTCDate() !== day
  ) {
    throw new QueueValidationError('queueDate must be a valid calendar date.');
  }

  return value;
}

export function validateQueuePriority(value: string): QueuePriority {
  if (!QUEUE_PRIORITIES.includes(value as QueuePriority)) {
    throw new QueueValidationError(
      `priority must be one of: ${QUEUE_PRIORITIES.join(', ')}.`,
    );
  }
  return value as QueuePriority;
}
