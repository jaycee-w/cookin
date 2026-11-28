import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

test('migrations retain prior records and allow Groq workspace settings and credentials', async () => {
  const pg = await PGlite.create();
  try {
    const sql = await readFile(new URL('../../netlify/database/migrations/20261119000100_initial/migration.sql', import.meta.url), 'utf8');
    await pg.exec(sql);
    await pg.exec(await readFile(new URL('../../netlify/database/migrations/20261119000200_decision_choices/migration.sql', import.meta.url), 'utf8'));
    await pg.exec(await readFile(new URL('../../netlify/database/migrations/20261119000300_demo_sessions/migration.sql', import.meta.url), 'utf8'));
    const result = await pg.query<{ table_name: string }>("SELECT table_name FROM information_schema.tables WHERE table_schema='public'");
    const names = result.rows.map(row => row.table_name);
    for (const name of ['user', 'session', 'account', 'verification', 'workspaces', 'workspace_members', 'connections', 'pending_actions',
      'decisions', 'watches', 'watch_targets', 'evidence_versions', 'decision_signals', 'runs', 'decision_choices', 'outcomes', 'report_access', 'deliveries', 'chart_presets', 'demo_sessions']) {
      assert.ok(names.includes(name), name);
    }
    await pg.query('INSERT INTO "user" (id,name,email) VALUES ($1,$2,$3)', ['tester', 'Tester', 'test@cookin.test']);
    const ws = (await pg.query<{ id: string }>('INSERT INTO workspaces (name,owner_id) VALUES ($1,$2) RETURNING id', ['Practice', 'tester'])).rows[0].id;
    await pg.query("INSERT INTO workspace_members (workspace_id,email,role) VALUES ($1,$2,'admin')", [ws, 'test@cookin.test']);
    await assert.rejects(pg.query("INSERT INTO workspace_members (workspace_id,email,role) VALUES ($1,$2,'editor')", [ws, 'test@cookin.test']), /unique/);
    await pg.query("UPDATE workspaces SET model_provider='mistral' WHERE id=$1", [ws]);
    await pg.query("INSERT INTO connections (workspace_id,provider,label,secret_ciphertext) VALUES ($1,'mistral','Legacy','test-only')", [ws]);
    await pg.exec(await readFile(new URL('../../netlify/database/migrations/20261121000100_groq_model_provider/migration.sql', import.meta.url), 'utf8'));
    assert.equal((await pg.query<{ model_provider: string }>('SELECT model_provider FROM workspaces WHERE id=$1', [ws])).rows[0].model_provider, 'mistral');
    await pg.query("UPDATE workspaces SET model_provider='groq' WHERE id=$1", [ws]);
    await pg.query("INSERT INTO connections (workspace_id,provider,label,secret_ciphertext) VALUES ($1,'groq','New','test-only')", [ws]);
    const connections = await pg.query<{ provider: string }>('SELECT provider FROM connections WHERE workspace_id=$1 ORDER BY provider', [ws]);
    assert.deepEqual(connections.rows.map(row => row.provider), ['groq', 'mistral']);
  } finally {
    await pg.close();
  }
});
