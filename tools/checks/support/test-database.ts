/**
 * An in-memory PostgreSQL (PGlite) with every migration applied, served on a
 * local port so backend modules run unchanged through `pg`. `node --test` runs
 * each test file in its own process, so DATABASE_URL and the pool are per file.
 */
import { readdir, readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { hostAllowed, type PageFetcher, type SourcePageOptions } from '../../../src/backend/infrastructure/source-network';

const migrations = new URL('../../../netlify/database/migrations/', import.meta.url);

export async function startTestDatabase() {
  const pg = await PGlite.create();
  for (const name of (await readdir(migrations)).sort()) await pg.exec(await readFile(new URL(name + '/migration.sql', migrations), 'utf8'));
  let server: PGLiteSocketServer | undefined;
  for (let attempt = 0; !server; attempt++) {
    const port = 56000 + Math.floor(Math.random() * 4000);
    const candidate = new PGLiteSocketServer({ db: pg, host: '127.0.0.1', port, maxConnections: 8 });
    try {
      await candidate.start();
      server = candidate;
      process.env.DATABASE_URL = `postgresql://postgres@127.0.0.1:${port}/postgres`;
    } catch (error) { if (attempt > 4) throw error; }
  }
  return {
    pg,
    async stop() {
      const { database } = await import('../../../src/backend/infrastructure/postgres');
      await database().end();
      await server!.stop();
      await pg.close();
    },
  };
}

/**
 * A network stand-in that serves fixed bodies and applies the same host rule
 * as `sourcePage`, so tests exercise admission without leaving the machine.
 */
export function fakeFetcher(pages: Record<string, string | (() => string)>) {
  const calls: { url: string; options?: SourcePageOptions }[] = [];
  const fetchPage: PageFetcher = async (address, options) => {
    calls.push({ url: address, options });
    const url = new URL(address);
    if (!hostAllowed(url.hostname, options?.hosts)) throw new Error('Use an HTTPS URL on an approved source host.');
    const page = pages[address];
    if (page === undefined) throw new Error('The publisher returned HTTP 404.');
    const body = typeof page === 'function' ? page() : page;
    const limit = options?.maxBytes ?? 1_500_000;
    if (body.length > limit && !options?.partial) throw new Error('The source response exceeds the size limit.');
    return { url: address, body: body.slice(0, limit), truncated: body.length > limit };
  };
  return { fetchPage, calls };
}

/** A signed-in admin with a workspace and one saved decision. */
export async function seedWorkspace(pg: PGlite, name = 'Pilot', email = 'pm@cookin.test') {
  const user = email.split('@')[0];
  await pg.query('INSERT INTO "user" (id,name,email,"emailVerified") VALUES ($1,$2,$3,true) ON CONFLICT DO NOTHING', [user, user, email]);
  const workspace = (await pg.query<{ id: string }>('INSERT INTO workspaces (name,owner_id) VALUES ($1,$2) RETURNING id', [name, user])).rows[0].id;
  await pg.query("INSERT INTO workspace_members (workspace_id,email,role) VALUES ($1,$2,'admin')", [workspace, email]);
  return { workspace, user, email };
}
