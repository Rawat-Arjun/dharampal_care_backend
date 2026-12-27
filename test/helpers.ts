import { mock } from 'node:test';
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
