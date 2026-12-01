import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { handleSlack, isChannelMessage } from '../../src/backend/integrations/team-connectors';
import { seedWorkspace, startTestDatabase } from './support/test-database';

const SIGNING = 'test-signing-secret';
process.env.SLACK_SIGNING_SECRET = SIGNING;

/** An "Import to Cookin’" shortcut request, signed the way Slack signs it. */
function shortcut(channel: { id: string; name?: string }) {
  const payload = {
    type: 'message_action', callback_id: 'cookin_import_message', team: { id: 'T0TEST', domain: 'cookin-test' }, channel,
    message: { text: 'Fictional test: pilot teams asked for a weekly digest export.', ts: '1764535740.000100' }, trigger_id: 'trigger-1',
  };
  const body = new URLSearchParams({ payload: JSON.stringify(payload) }).toString();
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = 'v0=' + createHmac('sha256', SIGNING).update('v0:' + timestamp + ':' + body).digest('hex');
  return new Request('https://app.example.test/api/slack', {
    method: 'POST', body,
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-slack-request-timestamp': timestamp, 'x-slack-signature': signature },
  });
}

test('the Slack shortcut imports channel messages only', () => {
  assert.equal(isChannelMessage({ id: 'C0CL2D249EE', name: 'all-cookin' }), true);
  assert.equal(isChannelMessage({ id: 'G01PRIVATE', name: 'pricing-team' }), true);
  assert.equal(isChannelMessage({ id: 'D0CL69T0B4L', name: 'directmessage' }), false);
  assert.equal(isChannelMessage({ id: 'G0GROUPDM', name: 'mpdm-ana--ben-1' }), false);
  assert.equal(isChannelMessage({ id: 'C0GROUPDM', name: 'mpdm-ana--ben-1' }), false);
});

describe('Slack shortcut requests', () => {
  let db: Awaited<ReturnType<typeof startTestDatabase>>;
  before(async () => {
    db = await startTestDatabase();
    const { workspace } = await seedWorkspace(db.pg);
    await db.pg.query("INSERT INTO connections (workspace_id,provider,external_id,label,secret_ciphertext) VALUES ($1,'slack','T0TEST','Cookin','test-only')", [workspace]);
  });
  after(() => db.stop());

  /** Runs the deferred modal job; the fake token cannot open a real Slack modal, so its error is expected. */
  async function send(channel: { id: string; name?: string }) {
    const jobs: (() => Promise<void>)[] = [];
    const response = await handleSlack(shortcut(channel), job => jobs.push(job));
    for (const job of jobs) await job().catch(() => undefined);
    const tokens = await db.pg.query("SELECT 1 FROM pending_actions WHERE kind='slack-import'");
    return { status: response.status, jobs: jobs.length, imports: tokens.rows.length };
  }

  test('a DM gets the channel-only notice and no import; a channel message gets an import link', async () => {
    assert.deepEqual(await send({ id: 'D0CL69T0B4L', name: 'directmessage' }), { status: 200, jobs: 1, imports: 0 });
    assert.deepEqual(await send({ id: 'C0CL2D249EE', name: 'all-cookin' }), { status: 200, jobs: 1, imports: 1 });
    const unsigned = new Request('https://app.example.test/api/slack', { method: 'POST', body: 'payload=%7B%7D' });
    assert.equal((await handleSlack(unsigned, () => undefined)).status, 401);
  });
});
