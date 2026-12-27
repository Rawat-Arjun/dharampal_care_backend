export const APPOINTMENT_STATUSES = ['booked', 'cancelled', 'completed'] as const;

export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

export const STAFF_UPDATABLE_APPOINTMENT_STATUSES = ['completed', 'cancelled'] as const;

export type StaffAppointmentStatus = (typeof STAFF_UPDATABLE_APPOINTMENT_STATUSES)[number];

export interface CreateAppointmentInput {
  doctorId: string;
  scheduledAt: string;
}

export interface UpdateAppointmentStatusInput {
  status: StaffAppointmentStatus;
}

export interface Appointment {
  id: string;
  patientId: string;
  doctorId: string;
  scheduledAt: string;
  durationMinutes: number;
  status: AppointmentStatus;
  createdAt: string;
  updatedAt: string;
}

export class AppointmentValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AppointmentValidationError';
  }
}

export class AppointmentNotFoundError extends Error {
  constructor() {
    super('Appointment not found');
    this.name = 'AppointmentNotFoundError';
  }
}

export class AppointmentForbiddenError extends Error {
  constructor() {
    super('You do not have access to this appointment');
    this.name = 'AppointmentForbiddenError';
  }
}

export class AppointmentConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AppointmentConflictError';
  }
}
