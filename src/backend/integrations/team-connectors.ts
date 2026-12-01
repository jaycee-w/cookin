import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { EvidenceInput } from '../../shared/decision-schema';
import { appOrigin, CookinError, getWorkspace, requireAdmin, type Identity, type Workspace } from '../workspaces/workspace-access';
import { connectionSecret, pendingAction, saveConnection, tokenHash, type Connection } from './provider-connections';
import { first, rows, transaction } from '../infrastructure/postgres';
import { encrypt } from '../infrastructure/encryption';
import { providerFetch } from '../infrastructure/source-network';

export const oauthProviders = z.enum(['slack', 'linear', 'notion']);
type OAuthProvider = z.infer<typeof oauthProviders>;
const notionVersion = '2026-03-11';
const issuer = {
  slack: 'https://slack.com/oauth/v2/authorize',
  linear: 'https://linear.app/oauth/authorize',
  notion: 'https://api.notion.com/v1/oauth/authorize',
};
function oauthConfig(provider: OAuthProvider) {
  const clientId = process.env[provider.toUpperCase() + '_CLIENT_ID'];
  const secret = process.env[provider.toUpperCase() + '_CLIENT_SECRET'];
  if (!clientId || !secret) throw new CookinError('This OAuth app has not been configured on the server.', 503);
  return { clientId, secret, redirectUri: appOrigin() + '/api/connect/' + provider };
}

export async function integrationStart(provider: OAuthProvider, workspace: Workspace, user: Identity) {
  if (provider !== 'linear') requireAdmin(workspace);
  const config = oauthConfig(provider);
  const state = await pendingAction(workspace.id, 'oauth:' + provider, {}, user.id);
  const destination = new URL(issuer[provider]);
  destination.searchParams.set('client_id', config.clientId);
  destination.searchParams.set('redirect_uri', config.redirectUri);
  destination.searchParams.set('state', state);
  if (provider === 'slack') destination.searchParams.set('scope', 'commands,chat:write');
  if (provider === 'linear') {
    destination.searchParams.set('scope', 'read,comments:create');
    destination.searchParams.set('response_type', 'code');
  }
  if (provider === 'notion') {
    destination.searchParams.set('owner', 'user');
    destination.searchParams.set('response_type', 'code');
  }
  return destination.href;
}

const slackToken = z.object({
  ok: z.literal(true), access_token: z.string(), team: z.object({ id: z.string(), name: z.string() }),
});
const linearToken = z.object({ access_token: z.string(), refresh_token: z.string().optional(), expires_in: z.number().optional() });
const notionToken = z.object({
  access_token: z.string(), refresh_token: z.string().optional(),
  expires_in: z.number().optional(), workspace_id: z.string(), workspace_name: z.string().nullable(),
});
const expiry = (seconds?: number) => seconds ? new Date(Date.now() + seconds * 1000) : null;
const formHeaders = { 'Content-Type': 'application/x-www-form-urlencoded' };
const jsonHeaders = { 'Content-Type': 'application/json' };

function notionAuth(config = oauthConfig('notion')) {
  return { ...jsonHeaders, 'Notion-Version': notionVersion, Authorization: 'Basic ' + Buffer.from(config.clientId + ':' + config.secret).toString('base64') };
}
function linearCredentials(config = oauthConfig('linear')) {
  return { client_id: config.clientId, client_secret: config.secret };
}

export async function integrationCallback(provider: OAuthProvider, state: string, code: string, user: Identity) {
  const record = await first<{ workspace_id: string }>(
    'DELETE FROM pending_actions WHERE token_hash=$1 AND kind=$2 AND user_id=$3 AND expires_at>now() RETURNING workspace_id',
    [tokenHash(state), 'oauth:' + provider, user.id],
  );
  if (!record) throw new CookinError('This connection request expired. Start again from Settings.');
  const workspace = await getWorkspace(record.workspace_id, user);
  if (!workspace) throw new CookinError('Workspace access changed.', 403);
  if (provider !== 'linear') requireAdmin(workspace);
  const config = oauthConfig(provider);
  if (provider === 'slack') {
    const data = slackToken.parse(await providerFetch('https://slack.com/api/oauth.v2.access', {
      method: 'POST', headers: formHeaders,
      body: new URLSearchParams({ client_id: config.clientId, client_secret: config.secret, code, redirect_uri: config.redirectUri }),
    }));
    if (await first('SELECT id FROM connections WHERE provider=\'slack\' AND external_id=$1 AND workspace_id<>$2', [data.team.id, workspace.id])) {
      throw new CookinError('This Slack workspace is already connected to a different Cookin’ workspace.');
    }
    await saveConnection({ workspace: workspace.id, provider, label: data.team.name, external: data.team.id, secret: { token: data.access_token } });
  } else if (provider === 'linear') {
    const data = linearToken.parse(await providerFetch('https://api.linear.app/oauth/token', {
      method: 'POST', headers: formHeaders,
      body: new URLSearchParams({ ...linearCredentials(config), code, redirect_uri: config.redirectUri, grant_type: 'authorization_code' }),
    }));
    await saveConnection({
      workspace: workspace.id, provider, label: 'Linear', owner: user.id, expires: expiry(data.expires_in),
      secret: { token: data.access_token, refresh: data.refresh_token },
    });
  } else {
    const data = notionToken.parse(await providerFetch('https://api.notion.com/v1/oauth/token', {
      method: 'POST', headers: notionAuth(config),
      body: JSON.stringify({ code, redirect_uri: config.redirectUri, grant_type: 'authorization_code' }),
    }));
    await saveConnection({
      workspace: workspace.id, provider, external: data.workspace_id, label: data.workspace_name || 'Notion', expires: expiry(data.expires_in),
      secret: { token: data.access_token, refresh: data.refresh_token },
    });
  }
  return workspace.id;
}

export async function integrationConnection(workspace: string, user: string, connectionId: string, provider: string) {
  const connection = await first<Connection>(
    'SELECT * FROM connections WHERE workspace_id=$1 AND id=$2 AND provider=$3 AND (owner_id IS NULL OR owner_id=$4)',
    [workspace, connectionId, provider, user],
  );
  if (!connection) throw new CookinError('This integration is unavailable in your workspace.', 404);
  return connection;
}

export async function accessToken(connection: Connection) {
  if (!connection.expires_at || new Date(connection.expires_at).getTime() > Date.now() + 60000) return connectionSecret(connection).token;
  return transaction(async client => {
    // Serialization matters because some OAuth providers rotate a refresh token on use.
    const updated = (await client.query<Connection>('SELECT * FROM connections WHERE id=$1 FOR UPDATE', [connection.id])).rows[0];
    if (!updated) throw new CookinError('Reconnect the integration in Settings.');
    const secret = connectionSecret(updated);
    if (!updated.expires_at || new Date(updated.expires_at).getTime() > Date.now() + 60000) return secret.token;
    if (!secret.refresh) throw new CookinError('Reconnect the integration in Settings.');
    const data = linearToken.parse(connection.provider === 'linear'
      ? await providerFetch('https://api.linear.app/oauth/token', {
        method: 'POST', headers: formHeaders,
        body: new URLSearchParams({ ...linearCredentials(), grant_type: 'refresh_token', refresh_token: secret.refresh }),
      })
      : await providerFetch('https://api.notion.com/v1/oauth/token', {
        method: 'POST', headers: notionAuth(),
        body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: secret.refresh }),
      }));
    await client.query('UPDATE connections SET secret_ciphertext=$2,expires_at=$3 WHERE id=$1',
      [connection.id, encrypt({ token: data.access_token, refresh: data.refresh_token ?? secret.refresh }, connection.workspace_id + ':' + connection.provider), expiry(data.expires_in)]);
    return data.access_token;
  });
}

async function linear<T>(token: string, query: string, variables: Record<string, string>) {
  const result = await providerFetch<{ data?: T; errors?: unknown[] }>('https://api.linear.app/graphql', {
    method: 'POST', headers: { ...jsonHeaders, Authorization: 'Bearer ' + token }, body: JSON.stringify({ query, variables }),
  });
  if (result.errors?.length || !result.data) throw new CookinError('Linear could not access this issue or perform the requested action.');
  return result.data;
}

function linearId(value: string) {
  const name = value.startsWith('https://linear.app/') ? new URL(value).pathname.match(/\/issue\/([^/]+)/)?.[1] : value;
  if (!name || !/^[a-z0-9-]{2,65}$/i.test(name)) throw new CookinError('Enter a Linear issue URL or identifier.');
  return name;
}

function notionId(value: string) {
  const name = value.split('?')[0].match(/[0-9a-f]{8}(?:-?[0-9a-f]{4}){3}-?[0-9a-f]{12}$/i)?.[0];
  if (!name) throw new CookinError('Enter a Notion page URL or page ID.');
  return name;
}

function notionHeaders(token: string) { return { ...jsonHeaders, 'Notion-Version': notionVersion, Authorization: 'Bearer ' + token }; }
type RichText = { plain_text: string }[];
type NotionBlock = { id: string; type: string; has_children: boolean } & Record<string, unknown>;
const textOf = (list: RichText | undefined) => list?.map(t => t.plain_text).join('') ?? '';

export async function previewIntegration(workspace: string, user: string, provider: 'linear' | 'notion', connectionId: string, locator: string): Promise<EvidenceInput> {
  const connection = await integrationConnection(workspace, user, connectionId, provider);
  const token = await accessToken(connection);
  const excerpts: EvidenceInput['excerpts'] = [];
  if (provider === 'linear') {
    const result = await linear<{ issue: { id: string; identifier: string; title: string; description: string | null; url: string; comments: { nodes: { id: string; body: string }[] } } | null }>(
      token, 'query ImportIssue($id:String!) { issue(id:$id) { id identifier title description url comments(first:12) { nodes { id body } } } }', { id: linearId(locator) },
    );
    if (!result.issue) throw new CookinError('Issue not found in this Linear account.');
    const issue = result.issue;
    if (issue.description?.trim()) excerpts.push({ text: issue.description.trim().slice(0, 4500), locator: 'Issue description' });
    for (const comment of issue.comments.nodes) if (comment.body.trim()) excerpts.push({ text: comment.body.trim().slice(0, 1600), locator: 'Comment ' + comment.id.slice(0, 8) });
    return { title: (issue.identifier + ' · ' + issue.title).slice(0, 240), origin: issue.url, sourceKey: 'linear:' + issue.id,
      kind: 'internal', coverage: excerpts.length ? 'excerpt' : 'metadata', modelAllowed: false, excerpts };
  }

  const id = notionId(locator);
  const httpHeaders = notionHeaders(token);
  const page = await providerFetch<{ id: string; url: string; properties?: Record<string, { type: string; title?: RichText }> }>(
    'https://api.notion.com/v1/pages/' + id, { headers: httpHeaders },
  );
  const queue = [{ id, depth: 0, cursor: '' }];
  for (let calls = 0; queue.length && calls < 4; calls++) {
    const parent = queue.shift()!;
    const result = await providerFetch<{ results: NotionBlock[]; next_cursor?: string }>(
      'https://api.notion.com/v1/blocks/' + parent.id + '/children?' +
      new URLSearchParams({ page_size: '35', ...(parent.cursor ? { start_cursor: parent.cursor } : {}) }), { headers: httpHeaders },
    );
    if (result.next_cursor) queue.unshift({ ...parent, cursor: result.next_cursor });
    for (const block of result.results) {
      const value = block[block.type] as { rich_text?: RichText } | undefined;
      const text = textOf(value?.rich_text).trim();
      if (text) excerpts.push({ text: text.slice(0, 1200), locator: 'Block ' + block.id.slice(0, 8) });
      if (block.has_children && parent.depth === 0 && !['child_page', 'child_database'].includes(block.type)) queue.push({ id: block.id, depth: 1, cursor: '' });
    }
  }
  const title = textOf(Object.values(page.properties ?? {}).find(property => property.type === 'title')?.title);
  return { title: (title || 'Notion page').slice(0, 240), origin: page.url, sourceKey: 'notion:' + page.id,
    kind: 'internal', coverage: excerpts.length ? 'excerpt' : 'metadata', modelAllowed: false, excerpts: excerpts.slice(0, 60) };
}

export async function deliverIntegration(provider: OAuthProvider, connection: Connection, destination: string, url: string) {
  const token = await accessToken(connection);
  if (provider === 'slack') {
    if (!/^[CG][A-Z0-9]{6,}$/.test(destination)) throw new CookinError('Enter a Slack channel ID.');
    const output = await providerFetch<{ ok: boolean; ts?: string; error?: string }>('https://slack.com/api/chat.postMessage', {
      method: 'POST', headers: { ...jsonHeaders, Authorization: 'Bearer ' + token },
      body: JSON.stringify({ channel: destination, text: 'Cookin’ decision report: ' + url, unfurl_links: false, unfurl_media: false }),
    });
    if (!output.ok) throw new CookinError('Slack could not post to this channel. Check that Cookin’ has joined it.');
    return { id: output.ts };
  }
  if (provider === 'linear') {
    const issue = await linear<{ issue: { id: string } }>(token, 'query ShareIssue($id:String!) { issue(id:$id) { id } }', { id: linearId(destination) });
    const result = await linear<{ commentCreate: { success: boolean; comment: { id: string } } }>(
      token, 'mutation Share($id:String!,$body:String!) { commentCreate(input:{issueId:$id,body:$body}) { success comment { id } } }',
      { id: issue.issue.id, body: '[Open the Cookin’ decision report](' + url + ')' },
    );
    if (!result.commentCreate.success) throw new CookinError('Linear could not create the comment.');
    return { id: result.commentCreate.comment.id };
  }
  const result = await providerFetch<{ results: { id: string }[] }>('https://api.notion.com/v1/blocks/' + notionId(destination) + '/children', {
    method: 'PATCH', headers: notionHeaders(token), body: JSON.stringify({
      children: [{ type: 'paragraph', paragraph: { rich_text: [{ type: 'text', text: { content: 'Open the Cookin’ decision report', link: { url } } }] } }],
    }),
  });
  return { id: result.results[0]?.id };
}

/** The "Import to Cookin’" message shortcut. Any conversation parses; only channel messages import. */
const slackAction = z.object({
  type: z.literal('message_action'), callback_id: z.literal('cookin_import_message'),
  team: z.object({ id: z.string(), domain: z.string().regex(/^[a-z0-9-]+$/) }),
  channel: z.object({ id: z.string().regex(/^[A-Z0-9]+$/), name: z.string().optional() }),
  message: z.object({ text: z.string().trim().min(1), ts: z.string().regex(/^\d+\.\d+$/) }),
  trigger_id: z.string().max(300),
});

export const SLACK_CHANNEL_ONLY = 'Import to Cookin’ works on channel messages only. Post the message in a channel and run ' +
  'the shortcut there, or paste it into Cookin’ as Pasted text.';

/**
 * Direct and group messages are private conversations, so they never enter a team workspace.
 * Public and private channels have C or G IDs; Slack names DMs "directmessage" and group DMs "mpdm-…".
 */
export function isChannelMessage(channel: { id: string; name?: string }) {
  return /^[CG]/.test(channel.id) && channel.name !== 'directmessage' && !channel.name?.startsWith('mpdm-');
}

/** Opens a Cookin’ modal in Slack with one mrkdwn section. */
async function openSlackModal(connection: Connection, triggerId: string, text: string) {
  await providerFetch('https://slack.com/api/views.open', {
    method: 'POST', headers: { ...jsonHeaders, Authorization: 'Bearer ' + connectionSecret(connection).token },
    body: JSON.stringify({ trigger_id: triggerId, view: {
      type: 'modal', title: { type: 'plain_text', text: 'Import to Cookin’' },
      close: { type: 'plain_text', text: 'Close' },
      blocks: [{ type: 'section', text: { type: 'mrkdwn', text } }],
    } }),
  });
}

export async function handleSlack(request: Request, after: (job: () => Promise<void>) => void) {
  const signing = process.env.SLACK_SIGNING_SECRET;
  const timestamp = request.headers.get('x-slack-request-timestamp') ?? '';
  if (!signing || !/^\d+$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return new Response(null, { status: 401 });
  const raw = await request.text();
  const actual = Buffer.from(request.headers.get('x-slack-signature') ?? '');
  const expected = Buffer.from('v0=' + createHmac('sha256', signing).update('v0:' + timestamp + ':' + raw).digest('hex'));
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return new Response(null, { status: 401 });
  const data = slackAction.safeParse(JSON.parse(new URLSearchParams(raw).get('payload') ?? '{}'));
  if (!data.success) return new Response(null, { status: 400 });
  const payload = data.data;
  const connection = await first<Connection>('SELECT * FROM connections WHERE provider=\'slack\' AND external_id=$1', [payload.team.id]);
  if (!connection) return new Response(null, { status: 404 });
  if (!isChannelMessage(payload.channel)) {
    after(() => openSlackModal(connection, payload.trigger_id, SLACK_CHANNEL_ONLY));
    return new Response(null, { status: 200 });
  }
  const origin = 'https://' + payload.team.domain + '.slack.com/archives/' + payload.channel.id + '/p' + payload.message.ts.replace('.', '');
  const info: EvidenceInput = {
    title: 'Slack message', origin, sourceKey: origin, kind: 'internal', coverage: 'excerpt', modelAllowed: false,
    excerpts: [{ text: payload.message.text.slice(0, 4500), locator: 'Selected message' }],
  };
  after(async () => {
    const token = await pendingAction(connection.workspace_id, 'slack-import', info);
    const href = appOrigin() + '/sign-in?next=' + encodeURIComponent('/workspace/' + connection.workspace_id + '/sources?slack=' + token);
    await openSlackModal(connection, payload.trigger_id, '<' + href + '|Review the selected message in Cookin’>');
  });
  return new Response(null, { status: 200 });
}
