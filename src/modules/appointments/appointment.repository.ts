import { ObjectId, type Collection, type Db, type Filter } from 'mongodb';
import { DOCTORS_COLLECTION } from '../doctors/doctor.repository.js';
import type { DoctorAvailabilityStatus } from '../doctors/doctor.types.js';
import type { AppointmentStatus } from './appointment.types.js';

export const APPOINTMENTS_COLLECTION = 'appointments';

const APPOINTMENT_INDEXES: ReadonlyArray<{
  key: { doctorId: 1; status: 1; scheduledAt: 1 } | { patientId: 1; scheduledAt: 1 };
  name: string;
}> = [
  {
    key: { doctorId: 1, status: 1, scheduledAt: 1 },
    name: 'doctor_status_scheduledAt',
  },
  {
    key: { patientId: 1, scheduledAt: 1 },
    name: 'patient_scheduledAt',
  },
];

export interface AppointmentDocument {
  _id: ObjectId;
  patientId: ObjectId;
  doctorId: ObjectId;
  scheduledAt: Date;
  durationMinutes: number;
  status: AppointmentStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface BookingCandidate {
  patientId: ObjectId;
  doctorId: ObjectId;
  scheduledAt: Date;
}

export type CreateBookingResult =
  | { outcome: 'created'; appointment: AppointmentDocument }
  | { outcome: 'doctor_not_found' }
  | { outcome: 'doctor_inactive' }
  | { outcome: 'conflict' };

interface DoctorBookingRecord {
  _id: ObjectId;
  availabilityStatus: DoctorAvailabilityStatus;
  consultationDurationMinutes: number;
  bookingVersion?: number;
}

export interface AppointmentRepository {
  ensureIndexes(): Promise<void>;
  createBooking(candidate: BookingCandidate): Promise<CreateBookingResult>;
  findByPatientId(patientId: ObjectId): Promise<AppointmentDocument[]>;
  findAll(): Promise<AppointmentDocument[]>;
  findById(id: ObjectId): Promise<AppointmentDocument | null>;
  updateStatusIfBooked(
    id: ObjectId,
    status: AppointmentStatus,
  ): Promise<AppointmentDocument | null>;
}

export class MongoAppointmentRepository implements AppointmentRepository {
  private readonly collection: Collection<AppointmentDocument>;
  private readonly doctors: Collection<DoctorBookingRecord>;
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
    this.collection = db.collection<AppointmentDocument>(APPOINTMENTS_COLLECTION);
    this.doctors = db.collection<DoctorBookingRecord>(DOCTORS_COLLECTION);
  }

  async ensureIndexes(): Promise<void> {
    await Promise.all(
      APPOINTMENT_INDEXES.map(({ key, name }) => this.collection.createIndex(key, { name })),
    );
  }

  /**
   * Books an appointment inside a MongoDB transaction.
   *
   * The doctor document is updated with `$inc: { bookingVersion: 1 }` inside the
   * transaction so concurrent booking attempts for the same doctor conflict at the
   * database level and are retried by the driver. After the lock write, the overlap
   * check and insert see a consistent snapshot, which makes the check-and-insert
   * safe without relying on a non-atomic pre-check.
   */
  async createBooking(candidate: BookingCandidate): Promise<CreateBookingResult> {
    const session = this.db.client.startSession();
    let result: CreateBookingResult = { outcome: 'conflict' };

    try {
      await session.withTransaction(async () => {
        const doctor = await this.doctors.findOneAndUpdate(
          { _id: candidate.doctorId },
          { $inc: { bookingVersion: 1 } },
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

        const scheduledEnd = new Date(
          candidate.scheduledAt.getTime() + doctor.consultationDurationMinutes * 60_000,
        );

        // [existingStart, existingEnd) overlaps [newStart, newEnd) iff
        // existingStart < newEnd AND existingEnd > newStart. Only booked
        // appointments block a slot, so cancelled/completed slots are reusable.
        const overlapFilter: Filter<AppointmentDocument> = {
          doctorId: candidate.doctorId,
          status: 'booked',
          scheduledAt: { $lt: scheduledEnd },
          $expr: {
            $gt: [
              {
                $add: [
                  '$scheduledAt',
                  { $multiply: ['$durationMinutes', 60_000] },
                ],
              },
              candidate.scheduledAt,
            ],
          },
        };

        const overlapping = await this.collection.findOne(overlapFilter, { session });
        if (overlapping) {
          result = { outcome: 'conflict' };
          return;
        }

        const now = new Date();
        const appointment: AppointmentDocument = {
          _id: new ObjectId(),
          patientId: candidate.patientId,
          doctorId: candidate.doctorId,
          scheduledAt: candidate.scheduledAt,
          durationMinutes: doctor.consultationDurationMinutes,
          status: 'booked',
          createdAt: now,
          updatedAt: now,
        };

        await this.collection.insertOne(appointment, { session });
        result = { outcome: 'created', appointment };
      });

      return result;
    } finally {
      await session.endSession();
    }
  }

  async findByPatientId(patientId: ObjectId): Promise<AppointmentDocument[]> {
    return this.collection
      .find({ patientId })
      .sort({ scheduledAt: 1, createdAt: 1 })
      .toArray();
  }

  async findAll(): Promise<AppointmentDocument[]> {
    return this.collection.find({}).sort({ scheduledAt: 1, createdAt: 1 }).toArray();
  }

  async findById(id: ObjectId): Promise<AppointmentDocument | null> {
    return this.collection.findOne({ _id: id });
  }

  async updateStatusIfBooked(
    id: ObjectId,
    status: AppointmentStatus,
  ): Promise<AppointmentDocument | null> {
    return this.collection.findOneAndUpdate(
      { _id: id, status: 'booked' },
      { $set: { status, updatedAt: new Date() } },
      { returnDocument: 'after' },
    );
  }
}
