import { ObjectId } from 'mongodb';
import { DoctorNotFoundError } from '../doctors/doctor.types.js';
import type { PatientService } from '../patients/patient.service.js';
import { PatientProfileNotFoundError } from '../patients/patient.types.js';
import type {
  AppointmentDocument,
  AppointmentRepository,
} from './appointment.repository.js';
import {
  AppointmentConflictError,
  AppointmentForbiddenError,
  AppointmentNotFoundError,
  AppointmentValidationError,
  type Appointment,
  type CreateAppointmentInput,
  type StaffAppointmentStatus,
} from './appointment.types.js';
import {
  parseAppointmentTime,
  validateStaffAppointmentStatus,
} from './appointment.validation.js';

export interface AppointmentService {
  bookAppointment(firebaseUid: string, input: CreateAppointmentInput): Promise<Appointment>;
  listMyAppointments(firebaseUid: string): Promise<Appointment[]>;
  getMyAppointment(firebaseUid: string, appointmentId: string): Promise<Appointment>;
  cancelMyAppointment(firebaseUid: string, appointmentId: string): Promise<Appointment>;
  listAllAppointments(): Promise<Appointment[]>;
  updateAppointmentStatus(
    appointmentId: string,
    status: StaffAppointmentStatus,
  ): Promise<Appointment>;
}

function parseObjectId(value: string, field: 'appointmentId' | 'doctorId'): ObjectId {
  if (!/^[a-fA-F0-9]{24}$/.test(value)) {
    throw new AppointmentValidationError(`Invalid ${field}.`);
  }
  return new ObjectId(value);
}

function toAppointment(document: AppointmentDocument): Appointment {
  return {
    id: document._id.toHexString(),
    patientId: document.patientId.toHexString(),
    doctorId: document.doctorId.toHexString(),
    scheduledAt: document.scheduledAt.toISOString(),
    durationMinutes: document.durationMinutes,
    status: document.status,
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
  };
}

export class AppointmentManagementService implements AppointmentService {
  constructor(
    private readonly appointments: AppointmentRepository,
    private readonly patients: PatientService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private async getPatientId(firebaseUid: string): Promise<ObjectId> {
    const profile = await this.patients.getProfile(firebaseUid);
    return new ObjectId(profile.id);
  }

  async bookAppointment(
    firebaseUid: string,
    input: CreateAppointmentInput,
  ): Promise<Appointment> {
    const doctorId = parseObjectId(input.doctorId, 'doctorId');
    const scheduledAt = parseAppointmentTime(input.scheduledAt, this.now());
    const patientId = await this.getPatientId(firebaseUid);

    const result = await this.appointments.createBooking({ patientId, doctorId, scheduledAt });

    switch (result.outcome) {
      case 'created':
        return toAppointment(result.appointment);
      case 'doctor_not_found':
        throw new DoctorNotFoundError();
      case 'doctor_inactive':
        throw new AppointmentConflictError('Doctor is not available for booking.');
      case 'conflict':
        throw new AppointmentConflictError(
          'The selected time slot is not available for this doctor.',
        );
    }
  }

  async listMyAppointments(firebaseUid: string): Promise<Appointment[]> {
    const patientId = await this.getPatientId(firebaseUid);
    const documents = await this.appointments.findByPatientId(patientId);
    return documents.map(toAppointment);
  }

  async getMyAppointment(firebaseUid: string, appointmentId: string): Promise<Appointment> {
    const id = parseObjectId(appointmentId, 'appointmentId');
    const patientId = await this.getPatientId(firebaseUid);
    const document = await this.appointments.findById(id);
    if (!document) {
      throw new AppointmentNotFoundError();
    }
    if (!document.patientId.equals(patientId)) {
      throw new AppointmentForbiddenError();
    }
    return toAppointment(document);
  }

  async cancelMyAppointment(firebaseUid: string, appointmentId: string): Promise<Appointment> {
    const id = parseObjectId(appointmentId, 'appointmentId');
    const patientId = await this.getPatientId(firebaseUid);
    const document = await this.appointments.findById(id);
    if (!document) {
      throw new AppointmentNotFoundError();
    }
    if (!document.patientId.equals(patientId)) {
      throw new AppointmentForbiddenError();
    }
    if (document.status !== 'booked') {
      throw new AppointmentConflictError('Only booked appointments can be cancelled.');
    }

    const updated = await this.appointments.updateStatusIfBooked(id, 'cancelled');
    if (!updated) {
      // Another request changed the status between the read and the atomic update.
      throw new AppointmentConflictError('Only booked appointments can be cancelled.');
    }
    return toAppointment(updated);
  }

  async listAllAppointments(): Promise<Appointment[]> {
    const documents = await this.appointments.findAll();
    return documents.map(toAppointment);
  }

  async updateAppointmentStatus(
    appointmentId: string,
    status: StaffAppointmentStatus,
  ): Promise<Appointment> {
    const targetStatus = validateStaffAppointmentStatus(status);
    const id = parseObjectId(appointmentId, 'appointmentId');
    const document = await this.appointments.findById(id);
    if (!document) {
      throw new AppointmentNotFoundError();
    }
    if (document.status !== 'booked') {
      throw new AppointmentConflictError(
        `Only booked appointments can be marked as ${targetStatus}.`,
      );
    }

    const updated = await this.appointments.updateStatusIfBooked(id, targetStatus);
    if (!updated) {
      throw new AppointmentConflictError(
        `Only booked appointments can be marked as ${targetStatus}.`,
      );
    }
    return toAppointment(updated);
  }
}
