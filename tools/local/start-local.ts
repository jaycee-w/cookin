import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

await mkdir('.local', { recursive: true });
const pg = await PGlite.create(process.env.COOKIN_LOCAL_DATABASE_DIR || '.local/postgres');
const server = new PGLiteSocketServer({ db: pg, host: '127.0.0.1', port: 55433, maxConnections: 24 });
await server.start();
const env = {
  NODE_ENV: 'development' as const,
  COOKIN_LOCAL_DEV: '1',
  DATABASE_URL: 'postgresql://postgres@127.0.0.1:55433/postgres',
  BETTER_AUTH_URL: 'http://127.0.0.1:3000',
};
Object.assign(process.env, { NODE_ENV: env.NODE_ENV });
process.env.COOKIN_LOCAL_DEV = '1';
process.env.DATABASE_URL = env.DATABASE_URL;
process.env.BETTER_AUTH_URL = env.BETTER_AUTH_URL;
let secret = await readFile('.local/auth-secret', 'utf8').catch(() => '');
if (!secret) {
  secret = randomBytes(32).toString('hex');
  await writeFile('.local/auth-secret', secret, { mode: 0o600 });
}
process.env.BETTER_AUTH_SECRET = secret;
process.env.COOKIN_ENCRYPTION_KEY ||= secret;
await new Promise<void>((resolve, reject) => {
  const migration = spawn('npm', ['run', 'db:migrate'], { stdio: 'inherit', env: { ...process.env, ...env } });
  migration.once('error', reject);
  migration.once('exit', code => code === 0 ? resolve() : reject(new Error('Migration failed.')));
});
const { auth } = await import('../../src/backend/workspaces/workspace-access');
const { database } = await import('../../src/backend/infrastructure/postgres');
const email = 'pm@cookin.test';
const password = 'cookin-local-demo-2026';
if (!(await pg.query('SELECT id FROM "user" WHERE email=$1', [email])).rows.length) {
  await auth().api.signUpEmail({ body: { email, password, name: 'Demo PM' } });
  await pg.query('UPDATE "user" SET "emailVerified"=true WHERE email=$1', [email]);
}
await database().end();
const child = spawn('npm', ['run', 'dev', '--', '--hostname', '127.0.0.1'], {
  stdio: 'inherit',
  env: { ...process.env, ...env, BETTER_AUTH_SECRET: secret },
});
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => child.kill(signal));
await new Promise(resolve => child.once('exit', resolve));
await server.stop();
await pg.close();
