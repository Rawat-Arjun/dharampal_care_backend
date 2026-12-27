export const QUEUE_PRIORITIES = ['normal', 'emergency'] as const;

export type QueuePriority = (typeof QUEUE_PRIORITIES)[number];

export const QUEUE_STATUSES = [
  'waiting',
  'called',
  'serving',
  'completed',
  'skipped',
  'cancelled',
] as const;

export type QueueStatus = (typeof QUEUE_STATUSES)[number];

export const ACTIVE_QUEUE_STATUSES = ['waiting', 'called', 'serving'] as const;

export type ActiveQueueStatus = (typeof ACTIVE_QUEUE_STATUSES)[number];

export const TERMINAL_QUEUE_STATUSES = ['completed', 'skipped', 'cancelled'] as const;

export type TerminalQueueStatus = (typeof TERMINAL_QUEUE_STATUSES)[number];

export interface CreateQueueEntryInput {
  patientId: string;
  doctorId: string;
  appointmentId?: string | null;
  queueDate?: string;
  priority?: QueuePriority;
}

export interface ListQueueEntriesFilters {
  doctorId?: string;
  date?: string;
}

export interface QueueEntry {
  id: string;
  patientId: string;
  doctorId: string;
  appointmentId: string | null;
  tokenNumber: number;
  queueDate: string;
  priority: QueuePriority;
  status: QueueStatus;
  createdAt: string;
  updatedAt: string;
}

export interface QueueStatusView {
  queueEntry: QueueEntry;
  position: number | null;
  estimatedWaitMinutes: number;
  estimateNote: string;
}

export const QUEUE_ESTIMATE_NOTE =
  "Estimated waiting time is calculated from the doctor's consultation duration and the number of active patients ahead in the queue. It is an estimate only, not a guaranteed consultation time.";

export class QueueValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'QueueValidationError';
  }
}

export class QueueNotFoundError extends Error {
  constructor() {
    super('Queue entry not found');
    this.name = 'QueueNotFoundError';
  }
}

export class QueuePatientNotFoundError extends Error {
  constructor() {
    super('Patient not found');
    this.name = 'QueuePatientNotFoundError';
  }
}

export class QueueForbiddenError extends Error {
  constructor() {
    super('You do not have access to this queue entry');
    this.name = 'QueueForbiddenError';
  }
}

export class QueueConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'QueueConflictError';
  }
}
