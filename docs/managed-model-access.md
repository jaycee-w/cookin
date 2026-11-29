# Managed Model Access

Phase 5 · implemented November 27, 2026. Team members sign in and use AI without bringing an API key. Cookin pays for one DeepSeek account and limits its use. [README](../README.md#deployment-and-verification) owns dated release and acceptance evidence.

## What a user sees

| Who | Experience |
| --- | --- |
| Member of a signed-in team workspace | Chat works immediately. Under the composer: "AI provided by Cookin · 37 of 40 replies left today". |
| Member who hits an allowance | "You’ve reached today’s AI allowance. Your draft is kept in this tab. Try again after 4:00 PM." |
| Workspace admin | **Settings → AI** shows the source and allowance. **Use your own API key (advanced)** switches the workspace to its own DeepSeek or Groq key (BYOK). |
| Anonymous sample (`/demo`) | Guided flow; no model calls. |

There is no first-send consent modal. Each file’s **Allow AI to read** permission still decides what the model sees.

## How a request is served

```mermaid
sequenceDiagram
    participant B as Browser
    participant R as POST /api/workspaces/:id/chat
    participant A as model-access.ts
    participant L as usage-ledger.ts (model_requests)
    participant P as DeepSeek
    B->>R: message, draft, history, clientRequestId
    R->>R: origin, membership, bounded body (256 KB)
    R->>A: resolveModelAccess(workspace)
    A-->>R: billing cookin | workspace, key (server only)
    R->>L: admitRequest (advisory lock, caps, reservation)
    L-->>R: ledger id, or typed AiError
    R->>P: completion (+ ≤1 repair, ≤1 research continuation)
    P-->>R: streamed JSON + usage
    R->>L: settleRequest (actual usage or keep reservation)
    R-->>B: NDJSON progress, reply, complete | error {code, retry}
```

**Account resolution** (`src/backend/models/model-access.ts`):
1. Demo workspaces get no model.
2. A `suspended` workspace gets no AI.
3. `credential_mode = own_key` uses the workspace’s own connection.
4. Otherwise Cookin’s managed key, if `COOKIN_MANAGED_AI_POLICY` allows it.
5. Otherwise a legacy workspace connection, if one exists.

A turn keeps the account it was admitted with. If that account fails, Cookin never falls back to another account, model or billing source.

**Admission** (`src/backend/models/usage-ledger.ts`) runs in one transaction under a global advisory lock, so parallel requests on any web instance cannot double-spend:

| Control | Default | Applies to |
| --- | --- | --- |
| Concurrent turns | 1 per user, 1 chat turn per workspace | Every billing source |
| Burst | 5 per user and 15 per workspace per minute | Every billing source |
| Daily turns (UTC) | 40 per user, 150 per workspace (override per workspace) | Cookin-billed turns |
| Daily estimated spend | USD 5, all workspaces together | Cookin-billed turns |
| Duplicate request ID | Running → 409 wait; finished or changed inputs → 409 start a new request | Every billing source |

**Reservations and settlement:**
- Before the first provider call, a turn reserves a conservative cost at peak rates. The estimate covers the bounded prompt, the maximum output, 3 completions and 4 search/fetch calls.
- After the turn, actual token usage replaces the reservation, priced by `src/backend/models/model-tariff.ts`.
- If any call’s usage is unknown (a dropped stream, a timeout or Stop), the full reservation is kept and the status is `usage_unknown`.
- A lease that expires (a crashed process) is settled the same way by the next admission.

**Transport.** `src/backend/models/model-transport.ts` is the only module that knows provider URLs and how the key is attached. Chat, public research, optional source triage and the offline assumption benchmark (`npm run benchmark`, `assess()` in `model-assessment.ts`) all use it.

## Data model

| Table | Fields and use |
| --- | --- |
| `workspace_ai_access` | One optional row per workspace. Columns:<br>• `status`: `default`, `enabled` or `suspended`. Operator-owned; workspace admins cannot change it.<br>• `credential_mode`: `managed` or `own_key`. Chosen by a workspace admin through the `ai-credential-mode` action.<br>• `daily_turn_limit`: an operator override.<br>• `note`, `updated_by`, `updated_at`.<br>No row means: follow the policy, with managed credentials. |
| `model_requests` | One row per logical AI turn:<br>• actor, workspace, `client_request_id`, and a keyed `fingerprint` of the inputs;<br>• `purpose` (`chat`, or `source-triage` for the optional [source triage](source-monitoring.md#optional-ai-triage), capped by `COOKIN_SOURCE_TRIAGE_DAILY`), `billing`, mode, model and prompt version;<br>• `status`, reserved and settled micro-USD, token counts, provider calls, error code, lease and timestamps.<br>**Prompts, replies and source text are never stored.** |

## Configuration

| Variable | Meaning |
| --- | --- |
| `COOKIN_MANAGED_DEEPSEEK_API_KEY` | Cookin’s DeepSeek key. A server-only Railway variable that the owner sets. Never `NEXT_PUBLIC_*`, never in the database or logs. |
| `COOKIN_MANAGED_AI_POLICY` | `open`: every signed-in team workspace. `approved`: only workspaces with `status = enabled`. `off`: the kill switch. Defaults to `off` in production and `open` in loopback development. |
| `COOKIN_AI_USER_DAILY_TURNS`, `COOKIN_AI_WORKSPACE_DAILY_TURNS`, `COOKIN_AI_GLOBAL_DAILY_USD` | Operator ceilings (40, 150, 5). |

In loopback development, `DEEPSEEK_API_KEY` from `.env.local` stands in for the managed key.

## Operations

```sh
npm run ops:ai -- usage 7                 # turns, tokens and estimated spend per day
npm run ops:ai -- list                    # workspaces with AI settings rows
npm run ops:ai -- suspend <workspace-id> "reason"
npm run ops:ai -- enable <workspace-id>   # approve under the 'approved' policy
npm run ops:ai -- limit <workspace-id> 20
```

The script runs against `DATABASE_URL`. Production PostgreSQL has only a Railway private host, so `railway run` from a laptop cannot reach it. Two ways to work with production:
- Run the script inside the service with `railway ssh --service cookin-app`. This needs an SSH key registered with Railway; `tsx` is installed because `RAILPACK_PRUNE_DEPS=false`.
- Read the usage logs with `railway logs --service cookin-app`. Each line labeled `Simulate chat turn` carries the billing source, model, token counts and the turn’s `ledgerId`.

**Incident response:**
1. Set `COOKIN_MANAGED_AI_POLICY=off` to stop new managed turns.
2. Revoke the key at DeepSeek.
3. Inspect `model_requests`.
4. Re-enable only after a fresh canary.

The DeepSeek account is prepaid. Funding it with a small dedicated balance is the hard ceiling on loss, even if Cookin’s own caps were bypassed.

## Boundaries and deferred work

- **Where the key lives.** The key is in the web service’s environment. The original proposal put it in a separate credential broker (a Cloudflare Worker plus a Durable Object). That design remains the upgrade path if a pilot handles real confidential data; the transport module is its seam.
- **No background model calls for forecasts.** The legacy background estimate was retired in Phase 7; forecasts are developed in chat. Optional source triage (off) is the only job-side model call, metered as `source-triage`.
- **Request metadata only.** A lost response cannot be replayed. The user’s inputs stay in the tab, and an explicit new send starts a new turn.
- **Estimates are not invoices.** Spend figures come from Cookin’s tariff estimate. Provider invoices remain the accounting reference.
- **Fictional or approved public data only.** Processing real company confidential data needs its own review of provider data-handling terms.
