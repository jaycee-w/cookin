import { readdir, readFile } from 'node:fs/promises';
import { database, transaction } from '../../src/backend/infrastructure/postgres';

const directory = new URL('../../netlify/database/migrations/', import.meta.url);
try {
  await database().query('CREATE TABLE IF NOT EXISTS cookin_local_migrations (id text PRIMARY KEY)');
  for (const name of (await readdir(directory)).sort()) {
    await transaction(async client => {
      if ((await client.query('SELECT id FROM cookin_local_migrations WHERE id=$1', [name])).rowCount) return;
      await client.query(await readFile(new URL(name + '/migration.sql', directory), 'utf8'));
      await client.query('INSERT INTO cookin_local_migrations (id) VALUES ($1)', [name]);
    });
    console.log(name);
  }
} finally { await database().end(); }
