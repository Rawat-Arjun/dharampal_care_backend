import { ObjectId, type Collection, type Db } from 'mongodb';
import type { DoctorAvailabilityStatus } from './doctor.types.js';

export const DOCTORS_COLLECTION = 'doctors';
const DOCTOR_UNIQUE_INDEX_NAME = 'doctor_name_specialization_unique';

export interface DoctorDocument {
  _id: ObjectId;
  fullName: string;
  specialization: string;
  consultationDurationMinutes: number;
  availabilityStatus: DoctorAvailabilityStatus;
  createdAt: Date;
  updatedAt: Date;
}

export type NewDoctorDocument = Omit<DoctorDocument, '_id'>;

export type DoctorDocumentUpdate = Partial<
  Pick<
    DoctorDocument,
    'fullName' | 'specialization' | 'consultationDurationMinutes' | 'availabilityStatus' | 'updatedAt'
  >
>;

export interface DoctorRepository {
  ensureIndexes(): Promise<void>;
  findActive(): Promise<DoctorDocument[]>;
  findById(id: ObjectId): Promise<DoctorDocument | null>;
  create(document: NewDoctorDocument): Promise<DoctorDocument>;
  updateById(id: ObjectId, update: DoctorDocumentUpdate): Promise<DoctorDocument | null>;
}

export class MongoDoctorRepository implements DoctorRepository {
  private readonly collection: Collection<DoctorDocument>;

  constructor(db: Db) {
    this.collection = db.collection<DoctorDocument>(DOCTORS_COLLECTION);
  }

  async ensureIndexes(): Promise<void> {
    // Same name + specialization (case-insensitive) cannot be registered twice.
    await this.collection.createIndex(
      { fullName: 1, specialization: 1 },
      {
        unique: true,
        name: DOCTOR_UNIQUE_INDEX_NAME,
        collation: { locale: 'en', strength: 2 },
      },
    );
  }

  async findActive(): Promise<DoctorDocument[]> {
    return this.collection
      .find({ availabilityStatus: 'active' })
      .sort({ fullName: 1 })
      .toArray();
  }

  async findById(id: ObjectId): Promise<DoctorDocument | null> {
    return this.collection.findOne({ _id: id });
  }

  async create(document: NewDoctorDocument): Promise<DoctorDocument> {
    const newDocument: DoctorDocument = { _id: new ObjectId(), ...document };
    await this.collection.insertOne(newDocument);
    return newDocument;
  }

  async updateById(id: ObjectId, update: DoctorDocumentUpdate): Promise<DoctorDocument | null> {
    return this.collection.findOneAndUpdate(
      { _id: id },
      { $set: update },
      { returnDocument: 'after' },
    );
  }
}
