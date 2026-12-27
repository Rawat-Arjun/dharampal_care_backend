import { mock } from 'node:test';
import type { AppointmentService } from '../src/modules/appointments/appointment.service.js';
import type {
  Appointment,
  CreateAppointmentInput,
  StaffAppointmentStatus,
} from '../src/modules/appointments/appointment.types.js';
import type { DoctorService } from '../src/modules/doctors/doctor.service.js';
import type { CreateDoctorInput, Doctor, UpdateDoctorInput } from '../src/modules/doctors/doctor.types.js';
import type { PatientProfile } from '../src/modules/patients/patient.types.js';
import type { PatientService } from '../src/modules/patients/patient.service.js';
import type { QueueService } from '../src/modules/queue/queue.service.js';
import type {
  CreateQueueEntryInput,
  ListQueueEntriesFilters,
  QueueEntry,
  QueueStatusView,
} from '../src/modules/queue/queue.types.js';

export function createMockPatientService() {
  return {
    createProfile: mock.fn(async (): Promise<PatientProfile> => {
      throw new Error('PatientService.createProfile not stubbed');
    }),
    getProfile: mock.fn(async (): Promise<PatientProfile> => {
      throw new Error('PatientService.getProfile not stubbed');
    }),
    updateProfile: mock.fn(async (): Promise<PatientProfile> => {
      throw new Error('PatientService.updateProfile not stubbed');
    }),
  } satisfies PatientService;
}

export function createMockDoctorService() {
  return {
    listActiveDoctors: mock.fn(async (): Promise<Doctor[]> => {
      throw new Error('DoctorService.listActiveDoctors not stubbed');
    }),
    getDoctorById: mock.fn(async (_id: string): Promise<Doctor> => {
      throw new Error('DoctorService.getDoctorById not stubbed');
    }),
    createDoctor: mock.fn(async (_input: CreateDoctorInput): Promise<Doctor> => {
      throw new Error('DoctorService.createDoctor not stubbed');
    }),
    updateDoctor: mock.fn(async (_id: string, _input: UpdateDoctorInput): Promise<Doctor> => {
      throw new Error('DoctorService.updateDoctor not stubbed');
    }),
  } satisfies DoctorService;
}

export function createMockAppointmentService() {
  return {
    bookAppointment: mock.fn(
      async (_firebaseUid: string, _input: CreateAppointmentInput): Promise<Appointment> => {
        throw new Error('AppointmentService.bookAppointment not stubbed');
      },
    ),
    listMyAppointments: mock.fn(async (_firebaseUid: string): Promise<Appointment[]> => {
      throw new Error('AppointmentService.listMyAppointments not stubbed');
    }),
    getMyAppointment: mock.fn(
      async (_firebaseUid: string, _appointmentId: string): Promise<Appointment> => {
        throw new Error('AppointmentService.getMyAppointment not stubbed');
      },
    ),
    cancelMyAppointment: mock.fn(
      async (_firebaseUid: string, _appointmentId: string): Promise<Appointment> => {
        throw new Error('AppointmentService.cancelMyAppointment not stubbed');
      },
    ),
    listAllAppointments: mock.fn(async (): Promise<Appointment[]> => {
      throw new Error('AppointmentService.listAllAppointments not stubbed');
    }),
    updateAppointmentStatus: mock.fn(
      async (_appointmentId: string, _status: StaffAppointmentStatus): Promise<Appointment> => {
        throw new Error('AppointmentService.updateAppointmentStatus not stubbed');
      },
    ),
  } satisfies AppointmentService;
}

export function createMockQueueService() {
  return {
    createQueueEntry: mock.fn(async (_input: CreateQueueEntryInput): Promise<QueueEntry> => {
      throw new Error('QueueService.createQueueEntry not stubbed');
    }),
    listQueueEntries: mock.fn(
      async (_filters: ListQueueEntriesFilters): Promise<QueueEntry[]> => {
        throw new Error('QueueService.listQueueEntries not stubbed');
      },
    ),
    getQueueEntry: mock.fn(async (_queueEntryId: string): Promise<QueueEntry> => {
      throw new Error('QueueService.getQueueEntry not stubbed');
    }),
    callQueueEntry: mock.fn(async (_queueEntryId: string): Promise<QueueEntry> => {
      throw new Error('QueueService.callQueueEntry not stubbed');
    }),
    serveQueueEntry: mock.fn(async (_queueEntryId: string): Promise<QueueEntry> => {
      throw new Error('QueueService.serveQueueEntry not stubbed');
    }),
    completeQueueEntry: mock.fn(async (_queueEntryId: string): Promise<QueueEntry> => {
      throw new Error('QueueService.completeQueueEntry not stubbed');
    }),
    skipQueueEntry: mock.fn(async (_queueEntryId: string): Promise<QueueEntry> => {
      throw new Error('QueueService.skipQueueEntry not stubbed');
    }),
    cancelQueueEntry: mock.fn(async (_queueEntryId: string): Promise<QueueEntry> => {
      throw new Error('QueueService.cancelQueueEntry not stubbed');
    }),
    markQueueEntryEmergency: mock.fn(async (_queueEntryId: string): Promise<QueueEntry> => {
      throw new Error('QueueService.markQueueEntryEmergency not stubbed');
    }),
    listMyActiveQueueEntries: mock.fn(async (_firebaseUid: string): Promise<QueueEntry[]> => {
      throw new Error('QueueService.listMyActiveQueueEntries not stubbed');
    }),
    getMyQueueStatus: mock.fn(
      async (_firebaseUid: string, _queueEntryId: string): Promise<QueueStatusView> => {
        throw new Error('QueueService.getMyQueueStatus not stubbed');
      },
    ),
  } satisfies QueueService;
}
