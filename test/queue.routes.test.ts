import assert from 'node:assert/strict';
import { after, describe, it, mock } from 'node:test';
import { buildApp } from '../src/app.js';
import type { TokenVerifier, VerifiedToken } from '../src/middleware/auth.js';
import { AppointmentNotFoundError } from '../src/modules/appointments/appointment.types.js';
import { DoctorNotFoundError } from '../src/modules/doctors/doctor.types.js';
import {
  PatientProfileNotFoundError,
} from '../src/modules/patients/patient.types.js';
import type { QueueService } from '../src/modules/queue/queue.service.js';
import {
  QUEUE_ESTIMATE_NOTE,
  QueueConflictError,
  QueueForbiddenError,
  QueueNotFoundError,
  QueuePatientNotFoundError,
  QueueValidationError,
  type CreateQueueEntryInput,
  type ListQueueEntriesFilters,
  type QueueEntry,
  type QueueStatusView,
} from '../src/modules/queue/queue.types.js';
import {
  createMockAppointmentService,
  createMockDoctorService,
  createMockPatientService,
} from './helpers.js';

const STAFF_UID = 'firebase-staff-uid';
const PATIENT_UID = 'firebase-patient-uid';
const OTHER_PATIENT_UID = 'firebase-other-patient-uid';
const PATIENT_ID = '64b7f0c2a1b2c3d4e5f60718';
const OTHER_PATIENT_ID = '64b7f0c2a1b2c3d4e5f60799';
const DOCTOR_ID = '64b7f0c2a1b2c3d4e5f60719';
const APPOINTMENT_ID = '64b7f0c2a1b2c3d4e5f60720';
const QUEUE_ENTRY_ID = '64b7f0c2a1b2c3d4e5f60721';

const staffToken: VerifiedToken = { uid: STAFF_UID, email: 'staff@example.com' };
const patientToken: VerifiedToken = { uid: PATIENT_UID, email: 'patient@example.com' };
const otherPatientToken: VerifiedToken = { uid: OTHER_PATIENT_UID, email: 'other@example.com' };

const sampleQueueEntry: QueueEntry = {
  id: QUEUE_ENTRY_ID,
  patientId: PATIENT_ID,
  doctorId: DOCTOR_ID,
  appointmentId: null,
  tokenNumber: 1,
  queueDate: '2026-12-27',
  priority: 'normal',
  status: 'waiting',
  createdAt: '2026-12-27T09:00:00.000Z',
  updatedAt: '2026-12-27T09:00:00.000Z',
};

const sampleStatusView: QueueStatusView = {
  queueEntry: sampleQueueEntry,
  position: 1,
  estimatedWaitMinutes: 0,
  estimateNote: QUEUE_ESTIMATE_NOTE,
};

const validCreateBody = {
  patientId: PATIENT_ID,
  doctorId: DOCTOR_ID,
  appointmentId: APPOINTMENT_ID,
  queueDate: '2026-12-27',
  priority: 'emergency',
};

type QueueHandlers = {
  createQueueEntry: (input: CreateQueueEntryInput) => Promise<QueueEntry>;
  listQueueEntries: (filters: ListQueueEntriesFilters) => Promise<QueueEntry[]>;
  getQueueEntry: (id: string) => Promise<QueueEntry>;
  callQueueEntry: (id: string) => Promise<QueueEntry>;
  serveQueueEntry: (id: string) => Promise<QueueEntry>;
  completeQueueEntry: (id: string) => Promise<QueueEntry>;
  skipQueueEntry: (id: string) => Promise<QueueEntry>;
  cancelQueueEntry: (id: string) => Promise<QueueEntry>;
  markQueueEntryEmergency: (id: string) => Promise<QueueEntry>;
  listMyActiveQueueEntries: (firebaseUid: string) => Promise<QueueEntry[]>;
  getMyQueueStatus: (firebaseUid: string, id: string) => Promise<QueueStatusView>;
};

function setup(
  options: { staffUids?: ReadonlySet<string>; overrides?: Partial<QueueHandlers> } = {},
) {
  const overrides = options.overrides ?? {};
  const handlers = {
    createQueueEntry: mock.fn(
      overrides.createQueueEntry ??
        (async (_input: CreateQueueEntryInput): Promise<QueueEntry> => sampleQueueEntry),
    ),
    listQueueEntries: mock.fn(
      overrides.listQueueEntries ??
        (async (_filters: ListQueueEntriesFilters): Promise<QueueEntry[]> => [
          sampleQueueEntry,
        ]),
    ),
    getQueueEntry: mock.fn(
      overrides.getQueueEntry ??
        (async (_id: string): Promise<QueueEntry> => sampleQueueEntry),
    ),
    callQueueEntry: mock.fn(
      overrides.callQueueEntry ??
        (async (_id: string): Promise<QueueEntry> => ({
          ...sampleQueueEntry,
          status: 'called',
        })),
    ),
    serveQueueEntry: mock.fn(
      overrides.serveQueueEntry ??
        (async (_id: string): Promise<QueueEntry> => ({
          ...sampleQueueEntry,
          status: 'serving',
        })),
    ),
    completeQueueEntry: mock.fn(
      overrides.completeQueueEntry ??
        (async (_id: string): Promise<QueueEntry> => ({
          ...sampleQueueEntry,
          status: 'completed',
        })),
    ),
    skipQueueEntry: mock.fn(
      overrides.skipQueueEntry ??
        (async (_id: string): Promise<QueueEntry> => ({
          ...sampleQueueEntry,
          status: 'skipped',
        })),
    ),
    cancelQueueEntry: mock.fn(
      overrides.cancelQueueEntry ??
        (async (_id: string): Promise<QueueEntry> => ({
          ...sampleQueueEntry,
          status: 'cancelled',
        })),
    ),
    markQueueEntryEmergency: mock.fn(
      overrides.markQueueEntryEmergency ??
        (async (_id: string): Promise<QueueEntry> => ({
          ...sampleQueueEntry,
          priority: 'emergency',
        })),
    ),
    listMyActiveQueueEntries: mock.fn(
      overrides.listMyActiveQueueEntries ??
        (async (_firebaseUid: string): Promise<QueueEntry[]> => [sampleQueueEntry]),
    ),
    getMyQueueStatus: mock.fn(
      overrides.getMyQueueStatus ??
        (async (
          _firebaseUid: string,
          _id: string,
        ): Promise<QueueStatusView> => sampleStatusView),
    ),
  };

  const queue: QueueService = handlers;

  const verifyIdToken = mock.fn(async (token: string): Promise<VerifiedToken> => {
    if (token === 'staff-token') return staffToken;
    if (token === 'patient-token') return patientToken;
    if (token === 'other-patient-token') return otherPatientToken;
    throw new Error('Invalid or expired token');
  });
  const auth: TokenVerifier = { verifyIdToken };

  const app = buildApp({
    database: { ping: async () => undefined },
    auth,
    patients: createMockPatientService(),
    doctors: createMockDoctorService(),
    appointments: createMockAppointmentService(),
    queue,
    staffUids: options.staffUids ?? new Set([STAFF_UID]),
  });

  return { app, handlers };
}

describe('queue routes', () => {
  const apps: ReturnType<typeof setup>['app'][] = [];

  function create(options?: Parameters<typeof setup>[0]) {
    const context = setup(options);
    apps.push(context.app);
    return context;
  }

  after(async () => {
    await Promise.all(apps.map((app) => app.close()));
  });

  it('requires Firebase authentication for every queue endpoint', async () => {
    const { app, handlers } = create();

    const requests = [
      { method: 'POST' as const, url: '/queue', payload: validCreateBody },
      { method: 'GET' as const, url: '/queue' },
      { method: 'GET' as const, url: `/queue/${QUEUE_ENTRY_ID}` },
      { method: 'GET' as const, url: '/queue/me' },
      { method: 'GET' as const, url: `/queue/${QUEUE_ENTRY_ID}/status` },
      { method: 'PATCH' as const, url: `/queue/${QUEUE_ENTRY_ID}/call` },
      { method: 'PATCH' as const, url: `/queue/${QUEUE_ENTRY_ID}/serve` },
      { method: 'PATCH' as const, url: `/queue/${QUEUE_ENTRY_ID}/complete` },
      { method: 'PATCH' as const, url: `/queue/${QUEUE_ENTRY_ID}/skip` },
      { method: 'PATCH' as const, url: `/queue/${QUEUE_ENTRY_ID}/cancel` },
      { method: 'PATCH' as const, url: `/queue/${QUEUE_ENTRY_ID}/emergency` },
    ];

    for (const request of requests) {
      const missing = await app.inject(request);
      assert.equal(missing.statusCode, 401, `missing token for ${request.method} ${request.url}`);
      assert.deepEqual(missing.json(), { status: 'error', message: 'Unauthorized' });

      const invalid = await app.inject({
        ...request,
        headers: { authorization: 'Bearer invalid-token' },
      });
      assert.equal(invalid.statusCode, 401, `invalid token for ${request.method} ${request.url}`);
    }

    for (const handler of Object.values(handlers)) {
      assert.equal(handler.mock.callCount(), 0);
    }
  });

  it('forbids patients from staff queue endpoints even with spoofed roles', async () => {
    const { app, handlers } = create();

    const staffRequests = [
      { method: 'POST' as const, url: '/queue', payload: { ...validCreateBody, role: 'staff' } },
      { method: 'GET' as const, url: '/queue' },
      { method: 'GET' as const, url: `/queue/${QUEUE_ENTRY_ID}` },
      { method: 'PATCH' as const, url: `/queue/${QUEUE_ENTRY_ID}/call` },
      { method: 'PATCH' as const, url: `/queue/${QUEUE_ENTRY_ID}/serve` },
      { method: 'PATCH' as const, url: `/queue/${QUEUE_ENTRY_ID}/complete` },
      { method: 'PATCH' as const, url: `/queue/${QUEUE_ENTRY_ID}/skip` },
      { method: 'PATCH' as const, url: `/queue/${QUEUE_ENTRY_ID}/cancel` },
      { method: 'PATCH' as const, url: `/queue/${QUEUE_ENTRY_ID}/emergency` },
    ];

    for (const request of staffRequests) {
      const response = await app.inject({
        ...request,
        headers: {
          authorization: 'Bearer patient-token',
          'x-role': 'staff',
          'x-user-role': 'admin',
        },
        ...(request.payload !== undefined
          ? { payload: { ...request.payload, status: 'called', tokenNumber: 99 } }
          : {}),
      });
      assert.equal(response.statusCode, 403, `${request.method} ${request.url}`);
      assert.deepEqual(response.json(), {
        status: 'error',
        message: 'Forbidden: staff access required',
      });
    }

    for (const handler of Object.values(handlers)) {
      assert.equal(handler.mock.callCount(), 0);
    }
  });

  it('forbids staff queue access when no staff UIDs are configured', async () => {
    const { app, handlers } = create({ staffUids: new Set() });

    const list = await app.inject({
      method: 'GET',
      url: '/queue',
      headers: { authorization: 'Bearer staff-token' },
    });
    assert.equal(list.statusCode, 403);

    const update = await app.inject({
      method: 'PATCH',
      url: `/queue/${QUEUE_ENTRY_ID}/call`,
      headers: { authorization: 'Bearer staff-token' },
    });
    assert.equal(update.statusCode, 403);

    for (const handler of Object.values(handlers)) {
      assert.equal(handler.mock.callCount(), 0);
    }
  });

  it('lets staff create a queue entry and passes the validated body to the service', async () => {
    const { app, handlers } = create();

    const response = await app.inject({
      method: 'POST',
      url: '/queue',
      headers: { authorization: 'Bearer staff-token' },
      payload: validCreateBody,
    });

    assert.equal(response.statusCode, 201);
    assert.deepEqual(response.json(), {
      status: 'ok',
      message: 'Queue entry created',
      queueEntry: sampleQueueEntry,
    });
    assert.deepEqual(handlers.createQueueEntry.mock.calls[0]?.arguments, [validCreateBody]);
  });

  it('rejects token number, status, ownership and invalid fields in create bodies', async () => {
    const { app, handlers } = create();

    const invalidPayloads = [
      { ...validCreateBody, tokenNumber: 99 },
      { ...validCreateBody, status: 'called' },
      { ...validCreateBody, id: QUEUE_ENTRY_ID },
      { ...validCreateBody, firebaseUid: 'attacker' },
      { ...validCreateBody, priority: 'urgent' },
      { ...validCreateBody, appointmentId: 'not-an-id' },
      { ...validCreateBody, queueDate: '2026/12/27' },
      { ...validCreateBody, queueDate: '2026-12-27T00:00:00Z' },
      { ...validCreateBody, unknownField: true },
      { ...validCreateBody, patientId: 'bad-id' },
      { ...validCreateBody, doctorId: 'bad-id' },
      { doctorId: DOCTOR_ID },
      { patientId: PATIENT_ID },
      {},
    ];

    for (const payload of invalidPayloads) {
      const response = await app.inject({
        method: 'POST',
        url: '/queue',
        headers: { authorization: 'Bearer staff-token' },
        payload,
      });
      assert.equal(response.statusCode, 400, `expected 400 for ${JSON.stringify(payload)}`);
      assert.equal(response.json().status, 'error');
    }

    assert.equal(handlers.createQueueEntry.mock.callCount(), 0);
  });

  it('maps queue creation service errors to HTTP responses', async () => {
    const cases: Array<[Error, number, string]> = [
      [new QueueValidationError('Invalid patientId.'), 400, 'Invalid patientId.'],
      [new QueuePatientNotFoundError(), 404, 'Patient not found'],
      [new DoctorNotFoundError(), 404, 'Doctor not found'],
      [new AppointmentNotFoundError(), 404, 'Appointment not found'],
      [
        new QueueConflictError('Doctor is not available for queue registration.'),
        409,
        'Doctor is not available for queue registration.',
      ],
      [
        new QueueConflictError('This appointment is already registered in the queue.'),
        409,
        'This appointment is already registered in the queue.',
      ],
    ];

    for (const [error, statusCode, message] of cases) {
      const { app } = create({
        overrides: {
          createQueueEntry: async () => {
            throw error;
          },
        },
      });
      const response = await app.inject({
        method: 'POST',
        url: '/queue',
        headers: { authorization: 'Bearer staff-token' },
        payload: validCreateBody,
      });
      assert.equal(response.statusCode, statusCode, error.message);
      assert.deepEqual(response.json(), { status: 'error', message });
    }
  });

  it('lets staff list queue entries with optional doctor/date filters and validates queries', async () => {
    const { app, handlers } = create();

    const all = await app.inject({
      method: 'GET',
      url: '/queue',
      headers: { authorization: 'Bearer staff-token' },
    });
    assert.equal(all.statusCode, 200);
    assert.deepEqual(all.json(), { status: 'ok', queueEntries: [sampleQueueEntry] });
    assert.deepEqual(handlers.listQueueEntries.mock.calls[0]?.arguments, [{}]);

    const filtered = await app.inject({
      method: 'GET',
      url: `/queue?doctorId=${DOCTOR_ID}&date=2026-12-27`,
      headers: { authorization: 'Bearer staff-token' },
    });
    assert.equal(filtered.statusCode, 200);
    assert.deepEqual(
      { ...(handlers.listQueueEntries.mock.calls[1]?.arguments[0] as object) },
      { doctorId: DOCTOR_ID, date: '2026-12-27' },
    );

    const invalid = create();
    for (const url of [
      '/queue?doctorId=bad-id',
      '/queue?date=2026/12/27',
      '/queue?date=bad',
      '/queue?unknown=1',
    ]) {
      const response = await invalid.app.inject({
        method: 'GET',
        url,
        headers: { authorization: 'Bearer staff-token' },
      });
      assert.equal(response.statusCode, 400, url);
    }
    assert.equal(invalid.handlers.listQueueEntries.mock.callCount(), 0);
  });

  it('lets staff get a queue entry and validates ids or maps missing entries', async () => {
    const { app, handlers } = create();

    const found = await app.inject({
      method: 'GET',
      url: `/queue/${QUEUE_ENTRY_ID}`,
      headers: { authorization: 'Bearer staff-token' },
    });
    assert.equal(found.statusCode, 200);
    assert.deepEqual(found.json(), { status: 'ok', queueEntry: sampleQueueEntry });
    assert.deepEqual(handlers.getQueueEntry.mock.calls[0]?.arguments, [QUEUE_ENTRY_ID]);

    const invalid = create();
    const badId = await invalid.app.inject({
      method: 'GET',
      url: '/queue/not-an-id',
      headers: { authorization: 'Bearer staff-token' },
    });
    assert.equal(badId.statusCode, 400);
    assert.equal(invalid.handlers.getQueueEntry.mock.callCount(), 0);

    const missing = create({
      overrides: {
        getQueueEntry: async () => {
          throw new QueueNotFoundError();
        },
      },
    });
    const notFound = await missing.app.inject({
      method: 'GET',
      url: `/queue/${QUEUE_ENTRY_ID}`,
      headers: { authorization: 'Bearer staff-token' },
    });
    assert.equal(notFound.statusCode, 404);
    assert.deepEqual(notFound.json(), { status: 'error', message: 'Queue entry not found' });
  });

  it('lets staff perform each queue action and ignores body fields', async () => {
    const actions = [
      ['call', 'callQueueEntry', 'Patient called', { ...sampleQueueEntry, status: 'called' }],
      [
        'serve',
        'serveQueueEntry',
        'Patient is now being served',
        { ...sampleQueueEntry, status: 'serving' },
      ],
      [
        'complete',
        'completeQueueEntry',
        'Queue entry completed',
        { ...sampleQueueEntry, status: 'completed' },
      ],
      [
        'skip',
        'skipQueueEntry',
        'Queue entry skipped',
        { ...sampleQueueEntry, status: 'skipped' },
      ],
      [
        'cancel',
        'cancelQueueEntry',
        'Queue entry cancelled',
        { ...sampleQueueEntry, status: 'cancelled' },
      ],
      [
        'emergency',
        'markQueueEntryEmergency',
        'Queue entry marked as emergency',
        { ...sampleQueueEntry, priority: 'emergency' },
      ],
    ] as const;

    for (const [path, handlerName, message, expectedEntry] of actions) {
      const { app, handlers } = create();
      const response = await app.inject({
        method: 'PATCH',
        url: `/queue/${QUEUE_ENTRY_ID}/${path}`,
        headers: { authorization: 'Bearer staff-token' },
        payload: {
          status: 'completed',
          priority: 'normal',
          tokenNumber: 99,
          patientId: OTHER_PATIENT_ID,
          role: 'admin',
        },
      });

      assert.equal(response.statusCode, 200, path);
      assert.deepEqual(response.json(), {
        status: 'ok',
        message,
        queueEntry: expectedEntry,
      });
      assert.deepEqual(handlers[handlerName].mock.calls[0]?.arguments, [QUEUE_ENTRY_ID]);

      for (const [otherName, handler] of Object.entries(handlers)) {
        if (otherName !== handlerName) {
          assert.equal(handler.mock.callCount(), 0, `${otherName} should not run for ${path}`);
        }
      }
    }

    const invalid = create();
    const badId = await invalid.app.inject({
      method: 'PATCH',
      url: '/queue/bad-id/call',
      headers: { authorization: 'Bearer staff-token' },
    });
    assert.equal(badId.statusCode, 400);
    for (const handler of Object.values(invalid.handlers)) {
      assert.equal(handler.mock.callCount(), 0);
    }
  });

  it('maps queue action errors to HTTP responses', async () => {
    const cases: Array<
      [keyof QueueHandlers, string, number, string]
    > = [
      ['callQueueEntry', 'call', 409, 'Queue entry cannot transition from "called" to "called".'],
      ['serveQueueEntry', 'serve', 409, 'Another patient is already being served by this doctor.'],
      ['completeQueueEntry', 'complete', 404, 'Queue entry not found'],
      ['skipQueueEntry', 'skip', 400, 'Invalid queueEntryId.'],
      ['cancelQueueEntry', 'cancel', 404, 'Patient profile not found'],
      ['markQueueEntryEmergency', 'emergency', 409, 'Queue entry cannot be marked as emergency from status "completed".'],
    ];

    for (const [handlerName, path, statusCode, message] of cases) {
      const error =
        statusCode === 409
          ? new QueueConflictError(message)
          : statusCode === 404 && message === 'Queue entry not found'
            ? new QueueNotFoundError()
            : statusCode === 404
              ? new PatientProfileNotFoundError()
              : new QueueValidationError(message);

      const { app } = create({
        overrides: {
          [handlerName]: async () => {
            throw error;
          },
        } as Partial<QueueHandlers>,
      });
      const response = await app.inject({
        method: 'PATCH',
        url: `/queue/${QUEUE_ENTRY_ID}/${path}`,
        headers: { authorization: 'Bearer staff-token' },
      });
      assert.equal(response.statusCode, statusCode, `${path}: ${message}`);
      assert.deepEqual(response.json(), { status: 'error', message });
    }
  });

  it('lets patients list their active queue entries and maps missing profiles', async () => {
    const { app, handlers } = create();

    const response = await app.inject({
      method: 'GET',
      url: '/queue/me',
      headers: { authorization: 'Bearer patient-token' },
    });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { status: 'ok', queueEntries: [sampleQueueEntry] });
    assert.deepEqual(handlers.listMyActiveQueueEntries.mock.calls[0]?.arguments, [PATIENT_UID]);

    const missing = create({
      overrides: {
        listMyActiveQueueEntries: async () => {
          throw new PatientProfileNotFoundError();
        },
      },
    });
    const notFound = await missing.app.inject({
      method: 'GET',
      url: '/queue/me',
      headers: { authorization: 'Bearer patient-token' },
    });
    assert.equal(notFound.statusCode, 404);
    assert.deepEqual(notFound.json(), {
      status: 'error',
      message: 'Patient profile not found',
    });
  });

  it('lets patients view their own queue status and enforces ownership and errors', async () => {
    const { app, handlers } = create();

    const response = await app.inject({
      method: 'GET',
      url: `/queue/${QUEUE_ENTRY_ID}/status`,
      headers: { authorization: 'Bearer patient-token' },
    });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { status: 'ok', ...sampleStatusView });
    assert.deepEqual(handlers.getMyQueueStatus.mock.calls[0]?.arguments, [
      PATIENT_UID,
      QUEUE_ENTRY_ID,
    ]);

    const cases: Array<[Error, number, string]> = [
      [
        new QueueForbiddenError(),
        403,
        'You do not have access to this queue entry',
      ],
      [new QueueNotFoundError(), 404, 'Queue entry not found'],
      [new PatientProfileNotFoundError(), 404, 'Patient profile not found'],
      [new QueueValidationError('Invalid queueEntryId.'), 400, 'Invalid queueEntryId.'],
    ];

    for (const [error, statusCode, message] of cases) {
      const context = create({
        overrides: {
          getMyQueueStatus: async () => {
            throw error;
          },
        },
      });
      const errorResponse = await context.app.inject({
        method: 'GET',
        url: `/queue/${QUEUE_ENTRY_ID}/status`,
        headers: { authorization: 'Bearer other-patient-token' },
      });
      assert.equal(errorResponse.statusCode, statusCode, error.message);
      assert.deepEqual(errorResponse.json(), { status: 'error', message });
    }

    const invalid = create();
    const badId = await invalid.app.inject({
      method: 'GET',
      url: '/queue/not-an-id/status',
      headers: { authorization: 'Bearer patient-token' },
    });
    assert.equal(badId.statusCode, 400);
    assert.equal(invalid.handlers.getMyQueueStatus.mock.callCount(), 0);
  });
});
