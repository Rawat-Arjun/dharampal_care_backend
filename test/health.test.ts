import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { buildApp } from '../src/app.js';

describe('GET /health', () => {
  const app = buildApp();

  after(async () => {
    await app.close();
  });

  it('returns a structured JSON response indicating the backend is running', async () => {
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
});
