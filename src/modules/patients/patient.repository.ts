import { ObjectId, type Collection, type Db } from 'mongodb';
import type { PatientGender } from './patient.types.js';

export const PATIENTS_COLLECTION = 'patients';
const FIREBASE_UID_INDEX_NAME = 'firebaseUid_unique';

export interface PatientDocument {
  _id: ObjectId;
  firebaseUid: string;
  fullName: string;
  dateOfBirth: string;
  gender: PatientGender;
  email?: string;
  phoneNumber?: string;
  createdAt: Date;
  updatedAt: Date;
}

export type NewPatientDocument = Omit<PatientDocument, '_id'>;

export type PatientDocumentUpdate = Partial<
  Pick<PatientDocument, 'fullName' | 'dateOfBirth' | 'gender' | 'email' | 'phoneNumber' | 'updatedAt'>
>;

export interface PatientRepository {
  ensureIndexes(): Promise<void>;
  findByFirebaseUid(firebaseUid: string): Promise<PatientDocument | null>;
  create(document: NewPatientDocument): Promise<PatientDocument>;
  updateByFirebaseUid(
    firebaseUid: string,
    update: PatientDocumentUpdate,
  ): Promise<PatientDocument | null>;
}

export function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 11000
  );
}

export class MongoPatientRepository implements PatientRepository {
  private readonly collection: Collection<PatientDocument>;

  constructor(db: Db) {
    this.collection = db.collection<PatientDocument>(PATIENTS_COLLECTION);
  }

  async ensureIndexes(): Promise<void> {
    await this.collection.createIndex(
      { firebaseUid: 1 },
      { unique: true, name: FIREBASE_UID_INDEX_NAME },
    );
  }

  async findByFirebaseUid(firebaseUid: string): Promise<PatientDocument | null> {
    return this.collection.findOne({ firebaseUid });
  }

  async create(document: NewPatientDocument): Promise<PatientDocument> {
    const newDocument: PatientDocument = { _id: new ObjectId(), ...document };
    await this.collection.insertOne(newDocument);
    return newDocument;
  }

  async updateByFirebaseUid(
    firebaseUid: string,
    update: PatientDocumentUpdate,
  ): Promise<PatientDocument | null> {
    return this.collection.findOneAndUpdate(
      { firebaseUid },
      { $set: update },
      { returnDocument: 'after' },
    );
  }
}
