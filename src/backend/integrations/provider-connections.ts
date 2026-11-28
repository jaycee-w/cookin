import { createHash, randomBytes } from 'node:crypto';
import { first, rows } from '../infrastructure/postgres';
import { decrypt, encrypt } from '../infrastructure/encryption';

export type Connection = {
  id: string; workspace_id: string; provider: string; owner_id: string | null;
  external_id: string | null; label: string; secret_ciphertext: string;
  configuration: Record<string, string>; expires_at: Date | null;
};
export type ProviderSecret = { token: string; refresh?: string };

export function connectionSecret(connection: Connection) {
  return decrypt<ProviderSecret>(connection.secret_ciphertext, connection.workspace_id + ':' + connection.provider);
}

export async function saveConnection(input: {
  workspace: string; provider: string; owner?: string; external?: string; label: string;
  secret: ProviderSecret; configuration?: Record<string, string>; expires?: Date | null;
}) {
  const ciphertext = encrypt(input.secret, input.workspace + ':' + input.provider);
  return first<{ id: string }>(
    'INSERT INTO connections (workspace_id,provider,owner_id,external_id,label,secret_ciphertext,configuration,expires_at) ' +
    'VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ' +
    "ON CONFLICT (workspace_id,provider,(coalesce(owner_id,'')),(coalesce(external_id,''))) DO UPDATE SET " +
    'label=excluded.label, secret_ciphertext=excluded.secret_ciphertext, configuration=excluded.configuration, expires_at=excluded.expires_at RETURNING id',
    [input.workspace, input.provider, input.owner ?? null, input.external ?? null, input.label, ciphertext,
      JSON.stringify(input.configuration ?? {}), input.expires ?? null],
  );
}

export const connectionList = (workspace: string, userId: string) => rows<Pick<Connection, 'id' | 'provider' | 'label' | 'owner_id'>>(
  'SELECT id, provider, label, owner_id FROM connections WHERE workspace_id=$1 AND (owner_id IS NULL OR owner_id=$2) ORDER BY provider,label',
  [workspace, userId],
);

export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

export async function pendingAction(workspace: string, kind: string, payload: unknown, userId?: string) {
  const token = randomBytes(32).toString('base64url');
  await rows('INSERT INTO pending_actions (token_hash, workspace_id, user_id, kind, payload, expires_at) VALUES ($1,$2,$3,$4,$5,now()+interval \'15 minutes\')',
    [tokenHash(token), workspace, userId ?? null, kind, JSON.stringify(payload)]);
  return token;
}
