import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { signedJob, verifyJob } from '../../src/backend/infrastructure/signed-jobs';

test('the hosted fallback accepts only fresh, signed job payloads', async t => {
  const previous = process.env.COOKIN_ENCRYPTION_KEY;
  t.after(() => {
    if (previous) process.env.COOKIN_ENCRYPTION_KEY = previous;
    else delete process.env.COOKIN_ENCRYPTION_KEY;
  });
  process.env.COOKIN_ENCRYPTION_KEY = 'local-only-test-secret-do-not-reuse';
  const job = { type: 'watch' as const, id: randomUUID() };
  const signed = signedJob(job);
  const request = (body: string, headers: HeadersInit) => new Request('https://example.org/job', { method: 'POST', body, headers });
  assert.deepEqual(await verifyJob(request(signed.body, signed.headers)), job);
  assert.equal(await verifyJob(request(JSON.stringify({ ...job, id: randomUUID() }), signed.headers)), null);
  assert.equal(await verifyJob(request(signed.body, { ...signed.headers, 'X-Cookin-Job-Timestamp': String(Date.now() - 180000) })), null);
});
