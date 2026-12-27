import { ObjectId, type Collection, type Db, type Filter } from 'mongodb';
import { isDuplicateKeyError } from '../../config/database.js';
import { APPOINTMENTS_COLLECTION } from '../appointments/appointment.repository.js';
import type { AppointmentStatus } from '../appointments/appointment.types.js';
import { DOCTORS_COLLECTION } from '../doctors/doctor.repository.js';
import type { DoctorAvailabilityStatus } from '../doctors/doctor.types.js';
import { PATIENTS_COLLECTION } from '../patients/patient.repository.js';
import {
  ACTIVE_QUEUE_STATUSES,
  type QueuePriority,
  type QueueStatus,
} from './queue.types.js';

export const QUEUE_COLLECTION = 'queueEntries';

type QueueEntryIndexDefinition = {
  key:
    | { doctorId: 1; queueDate: 1; tokenNumber: 1 }
    | { appointmentId: 1 }
    | { doctorId: 1 }
    | { patientId: 1; status: 1; createdAt: 1 }
    | { doctorId: 1; queueDate: 1; status: 1; priority: 1; createdAt: 1 };
  options: {
    name: string;
    unique?: boolean;
    partialFilterExpression?: Record<string, unknown>;
  };
};

const QUEUE_ENTRY_INDEXES: ReadonlyArray<QueueEntryIndexDefinition> = [
  {
    key: { doctorId: 1, queueDate: 1, tokenNumber: 1 },
    options: { name: 'doctor_date_token_unique', unique: true },
  },
  {
    key: { appointmentId: 1 },
    options: {
      name: 'appointment_unique',
      unique: true,
      partialFilterExpression: { appointmentId: { $type: 'objectId' } },
    },
  },
  {
    // At most one serving patient per doctor, enforced by MongoDB itself.
    key: { doctorId: 1 },
    options: {
      name: 'doctor_serving_unique',
      unique: true,
      partialFilterExpression: { status: 'serving' },
    },
  },
  {
    key: { patientId: 1, status: 1, createdAt: 1 },
    options: { name: 'patient_status_createdAt' },
  },
  {
    key: { doctorId: 1, queueDate: 1, status: 1, priority: 1, createdAt: 1 },
    options: { name: 'doctor_date_status_priority_createdAt' },
  },
];

export interface QueueEntryDocument {
  _id: ObjectId;
  patientId: ObjectId;
  doctorId: ObjectId;
  appointmentId: ObjectId | null;
  tokenNumber: number;
  queueDate: string;
  priority: QueuePriority;
  status: QueueStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateQueueEntryCandidate {
  patientId: ObjectId;
  doctorId: ObjectId;
  appointmentId: ObjectId | null;
  queueDate: string;
  priority: QueuePriority;
}

export type CreateQueueEntryResult =
  | { outcome: 'created'; queueEntry: QueueEntryDocument }
  | { outcome: 'doctor_not_found' }
  | { outcome: 'doctor_inactive' }
  | { outcome: 'patient_not_found' }
  | { outcome: 'appointment_not_found' }
  | { outcome: 'appointment_mismatch' }
  | { outcome: 'appointment_not_booked' }
  | { outcome: 'duplicate_appointment' }
  | { outcome: 'token_conflict' };

export type StartServingResult =
  | { outcome: 'updated'; queueEntry: QueueEntryDocument }
  | { outcome: 'not_eligible' }
  | { outcome: 'serving_conflict' };

export interface QueueEntryFilters {
  doctorId?: ObjectId;
  queueDate?: string;
}

export interface QueueRepository {
  ensureIndexes(): Promise<void>;
  createEntry(candidate: CreateQueueEntryCandidate): Promise<CreateQueueEntryResult>;
  findAll(filters: QueueEntryFilters): Promise<QueueEntryDocument[]>;
  findById(id: ObjectId): Promise<QueueEntryDocument | null>;
  findActiveByPatientId(patientId: ObjectId): Promise<QueueEntryDocument[]>;
  findActiveByDoctorAndDate(doctorId: ObjectId, queueDate: string): Promise<QueueEntryDocument[]>;
  updateStatusIfIn(
    id: ObjectId,
    fromStatuses: readonly QueueStatus[],
    toStatus: QueueStatus,
  ): Promise<QueueEntryDocument | null>;
  markEmergencyIfEligible(id: ObjectId): Promise<QueueEntryDocument | null>;
  startServing(id: ObjectId): Promise<StartServingResult>;
}

interface DoctorQueueRecord {
  _id: ObjectId;
  availabilityStatus: DoctorAvailabilityStatus;
  queueVersion?: number;
}

interface PatientQueueRecord {
  _id: ObjectId;
}

interface AppointmentQueueRecord {
  _id: ObjectId;
  patientId: ObjectId;
  doctorId: ObjectId;
  status: AppointmentStatus;
}

export class MongoQueueRepository implements QueueRepository {
  private readonly collection: Collection<QueueEntryDocument>;
  private readonly doctors: Collection<DoctorQueueRecord>;
  private readonly patients: Collection<PatientQueueRecord>;
  private readonly appointments: Collection<AppointmentQueueRecord>;
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
    this.collection = db.collection<QueueEntryDocument>(QUEUE_COLLECTION);
    this.doctors = db.collection<DoctorQueueRecord>(DOCTORS_COLLECTION);
    this.patients = db.collection<PatientQueueRecord>(PATIENTS_COLLECTION);
    this.appointments = db.collection<AppointmentQueueRecord>(APPOINTMENTS_COLLECTION);
  }

  async ensureIndexes(): Promise<void> {
    await Promise.all(
      QUEUE_ENTRY_INDEXES.map(({ key, options }) => this.collection.createIndex(key, options)),
    );
  }

  /**
   * Registers a queue entry inside a MongoDB transaction.
   *
   * The doctor document is updated with `$inc: { queueVersion: 1 }` first so
   * concurrent registrations for the same doctor conflict at the database level
   * and are retried by the driver. The token is then computed as the current
   * maximum token for that doctor and queue date plus one, and inserted in the
   * same transaction. The unique `(doctorId, queueDate, tokenNumber)` index is a
   * second guard against duplicate tokens.
   */
  async createEntry(candidate: CreateQueueEntryCandidate): Promise<CreateQueueEntryResult> {
    const session = this.db.client.startSession();
    let result: CreateQueueEntryResult = { outcome: 'token_conflict' };

    try {
      await session.withTransaction(async () => {
        const doctor = await this.doctors.findOneAndUpdate(
          { _id: candidate.doctorId },
          { $inc: { queueVersion: 1 } },
          { returnDocument: 'after', session },
        );

        if (!doctor) {
          result = { outcome: 'doctor_not_found' };
          return;
        }
        if (doctor.availabilityStatus !== 'active') {
          result = { outcome: 'doctor_inactive' };
          return;
        }

        const patient = await this.patients.findOne(
          { _id: candidate.patientId },
          { session },
        );
        if (!patient) {
          result = { outcome: 'patient_not_found' };
          return;
        }

        if (candidate.appointmentId) {
          const appointment = await this.appointments.findOne(
            { _id: candidate.appointmentId },
            { session },
          );
          if (!appointment) {
            result = { outcome: 'appointment_not_found' };
            return;
          }
          if (
            !appointment.patientId.equals(candidate.patientId) ||
            !appointment.doctorId.equals(candidate.doctorId)
          ) {
            result = { outcome: 'appointment_mismatch' };
            return;
          }
          if (appointment.status !== 'booked') {
            result = { outcome: 'appointment_not_booked' };
            return;
          }

          const existingForAppointment = await this.collection.findOne(
            { appointmentId: candidate.appointmentId },
            { session },
          );
          if (existingForAppointment) {
            result = { outcome: 'duplicate_appointment' };
            return;
          }
        }

        const lastEntry = await this.collection.findOne(
          { doctorId: candidate.doctorId, queueDate: candidate.queueDate },
          {
            projection: { tokenNumber: 1 },
            sort: { tokenNumber: -1 },
            session,
          },
        );
        const tokenNumber = (lastEntry?.tokenNumber ?? 0) + 1;

        const now = new Date();
        const queueEntry: QueueEntryDocument = {
          _id: new ObjectId(),
          patientId: candidate.patientId,
          doctorId: candidate.doctorId,
          appointmentId: candidate.appointmentId,
          tokenNumber,
          queueDate: candidate.queueDate,
          priority: candidate.priority,
          status: 'waiting',
          createdAt: now,
          updatedAt: now,
        };

        await this.collection.insertOne(queueEntry, { session });
        result = { outcome: 'created', queueEntry };
      });

      return result;
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        const keyPattern = (error as { keyPattern?: Record<string, unknown> }).keyPattern;
        if (keyPattern && 'appointmentId' in keyPattern) {
          return { outcome: 'duplicate_appointment' };
        }
        return { outcome: 'token_conflict' };
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }

  async findAll(filters: QueueEntryFilters): Promise<QueueEntryDocument[]> {
    const filter: Filter<QueueEntryDocument> = {};
    if (filters.doctorId) filter.doctorId = filters.doctorId;
    if (filters.queueDate !== undefined) filter.queueDate = filters.queueDate;

    return this.collection
      .find(filter)
      .sort({ queueDate: 1, doctorId: 1, createdAt: 1, tokenNumber: 1 })
      .toArray();
  }

  async findById(id: ObjectId): Promise<QueueEntryDocument | null> {
    return this.collection.findOne({ _id: id });
  }

  async findActiveByPatientId(patientId: ObjectId): Promise<QueueEntryDocument[]> {
    return this.collection
      .find({ patientId, status: { $in: [...ACTIVE_QUEUE_STATUSES] } })
      .sort({ createdAt: 1, tokenNumber: 1 })
      .toArray();
  }

  async findActiveByDoctorAndDate(
    doctorId: ObjectId,
    queueDate: string,
  ): Promise<QueueEntryDocument[]> {
    return this.collection
      .find({
        doctorId,
        queueDate,
        status: { $in: [...ACTIVE_QUEUE_STATUSES] },
      })
      .sort({ priority: 1, createdAt: 1, tokenNumber: 1 })
      .toArray();
  }

  async updateStatusIfIn(
    id: ObjectId,
    fromStatuses: readonly QueueStatus[],
    toStatus: QueueStatus,
  ): Promise<QueueEntryDocument | null> {
    return this.collection.findOneAndUpdate(
      { _id: id, status: { $in: [...fromStatuses] } },
      { $set: { status: toStatus, updatedAt: new Date() } },
      { returnDocument: 'after' },
    );
  }

  async markEmergencyIfEligible(id: ObjectId): Promise<QueueEntryDocument | null> {
    return this.collection.findOneAndUpdate(
      { _id: id, status: { $in: ['waiting', 'called'] } },
      { $set: { priority: 'emergency', updatedAt: new Date() } },
      { returnDocument: 'after' },
    );
  }

  async startServing(id: ObjectId): Promise<StartServingResult> {
    try {
      const updated = await this.collection.findOneAndUpdate(
        { _id: id, status: 'called' },
        { $set: { status: 'serving', updatedAt: new Date() } },
        { returnDocument: 'after' },
      );
      if (!updated) {
        return { outcome: 'not_eligible' };
      }
      return { outcome: 'updated', queueEntry: updated };
    } catch (error) {
      // The partial unique index on { doctorId } for status "serving" rejects
      // a second concurrent serving patient for the same doctor.
      if (isDuplicateKeyError(error)) {
        return { outcome: 'serving_conflict' };
      }
      throw error;
    }
  }
}
