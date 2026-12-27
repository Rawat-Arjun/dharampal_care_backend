import { mock } from 'node:test';
import type { DoctorService } from '../src/modules/doctors/doctor.service.js';
import type { CreateDoctorInput, Doctor, UpdateDoctorInput } from '../src/modules/doctors/doctor.types.js';
import type { PatientProfile } from '../src/modules/patients/patient.types.js';
import type { PatientService } from '../src/modules/patients/patient.service.js';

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
