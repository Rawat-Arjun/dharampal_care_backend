import { ObjectId } from 'mongodb';
import {
  AppointmentNotFoundError,
} from '../appointments/appointment.types.js';
import { DoctorNotFoundError } from '../doctors/doctor.types.js';
import type { DoctorService } from '../doctors/doctor.service.js';
import type { PatientService } from '../patients/patient.service.js';
import type {
  QueueEntryDocument,
  QueueEntryFilters,
  QueueRepository,
} from './queue.repository.js';
import {
  ACTIVE_QUEUE_STATUSES,
  QUEUE_ESTIMATE_NOTE,
  QueueConflictError,
  QueueForbiddenError,
  QueueNotFoundError,
  QueuePatientNotFoundError,
  QueueValidationError,
  type ActiveQueueStatus,
  type CreateQueueEntryInput,
  type ListQueueEntriesFilters,
  type QueueEntry,
  type QueuePriority,
  type QueueStatus,
  type QueueStatusView,
} from './queue.types.js';
import { parseQueueDate, validateQueuePriority } from './queue.validation.js';

export interface QueueService {
  createQueueEntry(input: CreateQueueEntryInput): Promise<QueueEntry>;
  listQueueEntries(filters: ListQueueEntriesFilters): Promise<QueueEntry[]>;
  getQueueEntry(queueEntryId: string): Promise<QueueEntry>;
  callQueueEntry(queueEntryId: string): Promise<QueueEntry>;
  serveQueueEntry(queueEntryId: string): Promise<QueueEntry>;
  completeQueueEntry(queueEntryId: string): Promise<QueueEntry>;
  skipQueueEntry(queueEntryId: string): Promise<QueueEntry>;
  cancelQueueEntry(queueEntryId: string): Promise<QueueEntry>;
  markQueueEntryEmergency(queueEntryId: string): Promise<QueueEntry>;
  listMyActiveQueueEntries(firebaseUid: string): Promise<QueueEntry[]>;
  getMyQueueStatus(firebaseUid: string, queueEntryId: string): Promise<QueueStatusView>;
}

const STATUS_ORDER: Record<QueueStatus, number> = {
  serving: 0,
  called: 1,
  waiting: 2,
  completed: 3,
  skipped: 4,
  cancelled: 5,
};

const PRIORITY_ORDER: Record<QueuePriority, number> = {
  emergency: 0,
  normal: 1,
};

const CALL_FROM_STATUSES = ['waiting'] as const;
const COMPLETE_FROM_STATUSES = ['serving'] as const;
const SKIP_FROM_STATUSES = ['waiting', 'called'] as const;
const CANCEL_FROM_STATUSES = ['waiting', 'called'] as const;

function parseObjectId(
  value: string,
  field: 'patientId' | 'doctorId' | 'appointmentId' | 'queueEntryId',
): ObjectId {
  if (!/^[a-fA-F0-9]{24}$/.test(value)) {
    throw new QueueValidationError(`Invalid ${field}.`);
  }
  return new ObjectId(value);
}

function toQueueEntry(document: QueueEntryDocument): QueueEntry {
  return {
    id: document._id.toHexString(),
    patientId: document.patientId.toHexString(),
    doctorId: document.doctorId.toHexString(),
    appointmentId: document.appointmentId ? document.appointmentId.toHexString() : null,
    tokenNumber: document.tokenNumber,
    queueDate: document.queueDate,
    priority: document.priority,
    status: document.status,
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
  };
}

function isActiveQueueStatus(status: QueueStatus): status is ActiveQueueStatus {
  return ACTIVE_QUEUE_STATUSES.includes(status as ActiveQueueStatus);
}

/**
 * Queue ordering:
 * 1. serving patients, then called, then waiting;
 * 2. emergency before normal within the same status group;
 * 3. FIFO by creation time, then token number, then id as deterministic tie-breakers.
 */
function compareActiveQueueEntries(a: QueueEntryDocument, b: QueueEntryDocument): number {
  return (
    STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
    PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] ||
    a.createdAt.getTime() - b.createdAt.getTime() ||
    a.tokenNumber - b.tokenNumber ||
    a._id.toHexString().localeCompare(b._id.toHexString())
  );
}

function compareGroupedQueueEntries(a: QueueEntryDocument, b: QueueEntryDocument): number {
  return (
    a.queueDate.localeCompare(b.queueDate) ||
    a.doctorId.toHexString().localeCompare(b.doctorId.toHexString()) ||
    compareActiveQueueEntries(a, b)
  );
}

export class QueueManagementService implements QueueService {
  constructor(
    private readonly queue: QueueRepository,
    private readonly doctors: DoctorService,
    private readonly patients: PatientService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private async getPatientId(firebaseUid: string): Promise<ObjectId> {
    const profile = await this.patients.getProfile(firebaseUid);
    return new ObjectId(profile.id);
  }

  async createQueueEntry(input: CreateQueueEntryInput): Promise<QueueEntry> {
    const patientId = parseObjectId(input.patientId, 'patientId');
    const doctorId = parseObjectId(input.doctorId, 'doctorId');
    const appointmentId =
      input.appointmentId === undefined || input.appointmentId === null
        ? null
        : parseObjectId(input.appointmentId, 'appointmentId');
    const priority = validateQueuePriority(input.priority ?? 'normal');
    const queueDate = parseQueueDate(input.queueDate, this.now());

    const result = await this.queue.createEntry({
      patientId,
      doctorId,
      appointmentId,
      queueDate,
      priority,
    });

    switch (result.outcome) {
      case 'created':
        return toQueueEntry(result.queueEntry);
      case 'doctor_not_found':
        throw new DoctorNotFoundError();
      case 'doctor_inactive':
        throw new QueueConflictError('Doctor is not available for queue registration.');
      case 'patient_not_found':
        throw new QueuePatientNotFoundError();
      case 'appointment_not_found':
        throw new AppointmentNotFoundError();
      case 'appointment_mismatch':
        throw new QueueValidationError(
          'Appointment does not belong to the specified patient and doctor.',
        );
      case 'appointment_not_booked':
        throw new QueueConflictError('Only booked appointments can be added to the queue.');
      case 'duplicate_appointment':
        throw new QueueConflictError('This appointment is already registered in the queue.');
      case 'token_conflict':
        throw new QueueConflictError(
          'Queue entry could not be created due to a token conflict. Please retry.',
        );
    }
  }

  async listQueueEntries(filters: ListQueueEntriesFilters): Promise<QueueEntry[]> {
    const parsedFilters: QueueEntryFilters = {};
    if (filters.doctorId !== undefined) {
      parsedFilters.doctorId = parseObjectId(filters.doctorId, 'doctorId');
    }
    if (filters.date !== undefined) {
      parsedFilters.queueDate = parseQueueDate(filters.date, this.now());
    }

    const documents = await this.queue.findAll(parsedFilters);
    return [...documents].sort(compareGroupedQueueEntries).map(toQueueEntry);
  }

  async getQueueEntry(queueEntryId: string): Promise<QueueEntry> {
    const id = parseObjectId(queueEntryId, 'queueEntryId');
    const document = await this.queue.findById(id);
    if (!document) {
      throw new QueueNotFoundError();
    }
    return toQueueEntry(document);
  }

  private async transitionStatus(
    queueEntryId: string,
    fromStatuses: readonly QueueStatus[],
    targetStatus: QueueStatus,
  ): Promise<QueueEntry> {
    const id = parseObjectId(queueEntryId, 'queueEntryId');
    const document = await this.queue.findById(id);
    if (!document) {
      throw new QueueNotFoundError();
    }
    if (!fromStatuses.includes(document.status)) {
      throw new QueueConflictError(
        `Queue entry cannot transition from "${document.status}" to "${targetStatus}".`,
      );
    }

    const updated = await this.queue.updateStatusIfIn(id, fromStatuses, targetStatus);
    if (!updated) {
      // Another request changed the status between the read and the atomic update.
      throw new QueueConflictError(
        `Queue entry cannot transition from "${document.status}" to "${targetStatus}".`,
      );
    }
    return toQueueEntry(updated);
  }

  async callQueueEntry(queueEntryId: string): Promise<QueueEntry> {
    return this.transitionStatus(queueEntryId, CALL_FROM_STATUSES, 'called');
  }

  async serveQueueEntry(queueEntryId: string): Promise<QueueEntry> {
    const id = parseObjectId(queueEntryId, 'queueEntryId');
    const document = await this.queue.findById(id);
    if (!document) {
      throw new QueueNotFoundError();
    }
    if (document.status !== 'called') {
      throw new QueueConflictError(
        `Queue entry cannot transition from "${document.status}" to "serving".`,
      );
    }

    const result = await this.queue.startServing(id);
    switch (result.outcome) {
      case 'updated':
        return toQueueEntry(result.queueEntry);
      case 'not_eligible':
        throw new QueueConflictError(
          `Queue entry cannot transition from "${document.status}" to "serving".`,
        );
      case 'serving_conflict':
        throw new QueueConflictError('Another patient is already being served by this doctor.');
    }
  }

  async completeQueueEntry(queueEntryId: string): Promise<QueueEntry> {
    return this.transitionStatus(queueEntryId, COMPLETE_FROM_STATUSES, 'completed');
  }

  async skipQueueEntry(queueEntryId: string): Promise<QueueEntry> {
    return this.transitionStatus(queueEntryId, SKIP_FROM_STATUSES, 'skipped');
  }

  async cancelQueueEntry(queueEntryId: string): Promise<QueueEntry> {
    return this.transitionStatus(queueEntryId, CANCEL_FROM_STATUSES, 'cancelled');
  }

  async markQueueEntryEmergency(queueEntryId: string): Promise<QueueEntry> {
    const id = parseObjectId(queueEntryId, 'queueEntryId');
    const document = await this.queue.findById(id);
    if (!document) {
      throw new QueueNotFoundError();
    }
    if (document.status !== 'waiting' && document.status !== 'called') {
      throw new QueueConflictError(
        `Queue entry cannot be marked as emergency from status "${document.status}".`,
      );
    }

    const updated = await this.queue.markEmergencyIfEligible(id);
    if (!updated) {
      throw new QueueConflictError(
        `Queue entry cannot be marked as emergency from status "${document.status}".`,
      );
    }
    return toQueueEntry(updated);
  }

  async listMyActiveQueueEntries(firebaseUid: string): Promise<QueueEntry[]> {
    const patientId = await this.getPatientId(firebaseUid);
    const documents = await this.queue.findActiveByPatientId(patientId);
    return [...documents].sort(compareGroupedQueueEntries).map(toQueueEntry);
  }

  async getMyQueueStatus(firebaseUid: string, queueEntryId: string): Promise<QueueStatusView> {
    const id = parseObjectId(queueEntryId, 'queueEntryId');
    const patientId = await this.getPatientId(firebaseUid);
    const document = await this.queue.findById(id);
    if (!document) {
      throw new QueueNotFoundError();
    }
    if (!document.patientId.equals(patientId)) {
      throw new QueueForbiddenError();
    }

    const queueEntry = toQueueEntry(document);
    if (!isActiveQueueStatus(document.status)) {
      return {
        queueEntry,
        position: null,
        estimatedWaitMinutes: 0,
        estimateNote: QUEUE_ESTIMATE_NOTE,
      };
    }

    const doctor = await this.doctors.getDoctorById(document.doctorId.toHexString());
    const activeEntries = await this.queue.findActiveByDoctorAndDate(
      document.doctorId,
      document.queueDate,
    );
    const ordered = [...activeEntries].sort(compareActiveQueueEntries);
    const index = ordered.findIndex((entry) => entry._id.equals(document._id));
    const position = index >= 0 ? index + 1 : null;
    const estimatedWaitMinutes =
      position === null ? 0 : (position - 1) * doctor.consultationDurationMinutes;

    return {
      queueEntry,
      position,
      estimatedWaitMinutes,
      estimateNote: QUEUE_ESTIMATE_NOTE,
    };
  }
}
