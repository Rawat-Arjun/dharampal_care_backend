import assert from 'node:assert/strict';
import { after, describe, it, mock } from 'node:test';
import { buildApp } from '../src/app.js';
import { createMockAppointmentService, createMockDoctorService, createMockPatientService, createMockQueueService } from './helpers.js';

const auth = {
  verifyIdToken: async () => ({ uid: 'test-user' }),
};

describe('health endpoints', () => {
  const ping = mock.fn(async () => undefined);
  const app = buildApp({
    database: { ping },
    auth,
    patients: createMockPatientService(),
    doctors: createMockDoctorService(),
    appointments: createMockAppointmentService(),
    queue: createMockQueueService(),
    staffUids: new Set(),
  });

  after(async () => {
    await app.close();
  });

  it('GET /health returns a structured JSON response indicating the backend is running', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/health',
    });

    assert.equal(response.statusCode, 200);
    assert.match(response.headers['content-type'] ?? '', /^application\/json/);

    const body = response.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.service, 'dharampal-care-backend');
    assert.equal(body.message, 'Backend is running');
    assert.ok(!Number.isNaN(Date.parse(body.timestamp)));
  });

  it('GET /health/database returns 200 when the database ping succeeds', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/health/database',
    });

    assert.equal(response.statusCode, 200);
    assert.match(response.headers['content-type'] ?? '', /^application\/json/);

    const body = response.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.database, 'connected');
    assert.equal(body.message, 'Database connection is healthy');
    assert.ok(!Number.isNaN(Date.parse(body.timestamp)));
    assert.equal(ping.mock.callCount(), 1);
  });

  it('GET /health/database returns 503 when the database ping fails', async () => {
    const failingPing = mock.fn(async () => {
      throw new Error('connection refused');
    });
    const failingApp = buildApp({
      database: { ping: failingPing },
      auth,
      patients: createMockPatientService(),
      doctors: createMockDoctorService(),
      appointments: createMockAppointmentService(),
      queue: createMockQueueService(),
      staffUids: new Set(),
    });

    try {
      const response = await failingApp.inject({
        method: 'GET',
        url: '/health/database',
      });

      assert.equal(response.statusCode, 503);
      const body = response.json();
      assert.equal(body.status, 'error');
      assert.equal(body.database, 'disconnected');
      assert.equal(body.message, 'Database connection failed');
      assert.ok(!Number.isNaN(Date.parse(body.timestamp)));
      assert.equal(failingPing.mock.callCount(), 1);
    } finally {
      await failingApp.close();
    }
  });
});
