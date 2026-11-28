# Cookin’ Architecture

The map of the running system. It covers:
- which page serves which feature;
- what each backend module does;
- every table and field, and where each is used;
- how data moves after a click.

Product rules live in the [conversation contract](simulate-language-plan.md) and the [evidence contract](evidence-led-forecast-plan.md). Managed AI is described in [managed model access](managed-model-access.md).

## 1. System overview

```mermaid
flowchart LR
    U[Browser<br/>React client components] -->|page loads| P[Next.js server pages<br/>src/app]
    U -->|POST actions, chat stream| A[API routes<br/>src/app/api]
    P --> B[Backend modules<br/>src/backend]
    A --> B
    B --> D[(PostgreSQL)]
    B -->|chat, research| M[DeepSeek / Groq]
    B -->|imports, exports| I[Slack · Linear · Notion · Datawrapper]
    B -->|source refresh| S[Public feeds and pages]
    U -->|preview simulation in browser| E[Shared engine<br/>src/shared/simulation.ts]
    B -->|exact recompute on save| E
```

| Layer | Folder | Responsibility |
| --- | --- | --- |
| Routes | `src/app/` | URLs, server-side data loading, API handlers |
| UI | `src/frontend/` | Client components: conversation, decision editor, evidence, settings |
| Backend | `src/backend/` | Authorization, persistence, model calls, connectors, source monitoring |
| Shared | `src/shared/` | Zod schemas, provenance rules, readiness checks, the deterministic engine. Imported by both browser and server |
| Schema | `netlify/database/migrations/` | Ordered SQL migrations, applied by `tools/local/migrate-database.ts` on every host |
| Tools | `tools/` | Local launcher, tests, smoke test, evaluations, operator and release scripts |

## 2. Pages → features → backend

Every workspace page calls `pageWorkspace()` (`src/backend/workspaces/page-access.ts`). It accepts a signed-in member or a valid demo cookie, sends anyone else to sign-in, and returns 404 for non-members.

| URL | Feature | Server data | Main component |
| --- | --- | --- | --- |
| `/` | Marketing page with a live sample chart | none; `src/shared/packaging-sample.ts` | `src/app/(public)/page.tsx` |
| `/demo` | Guided fictional walkthrough; starts an anonymous 24-hour sample workspace | none | `frontend/workspaces/demo-walkthrough.tsx` |
| `/sign-in` | Google sign-in; in loopback development, the local demo PM | `identity()` | `frontend/workspaces/sign-in-form.tsx` |
| `/workspace` | Lists my workspaces; creates a workspace | `workspace_members`, `workspaces` | `frontend/workspaces/workspace-create.tsx` |
| `/workspace/:id` | Decision library and "Needs a review" (new signals, due reviews) | `listDecisions()` | page file |
| `/workspace/:id/decisions/:decision` (`new` for a fresh one) | The decision workspace: chat, draft, review, preview, save, export, signals, team choice, outcome | `findDecision`, `listEvidence`, `listRuns`, `listSignals`, `listWatches`, `listChoices`, `listOutcomes`, `getPreset`, `connectionList` | `frontend/decisions/decision-editor.tsx` + `simulate-conversation.tsx` |
| `/workspace/:id/sources` | Import evidence; follow sources (watches); evidence library | `listEvidence`, `listWatches`, `connectionList` | `frontend/evidence/evidence-import.tsx`, `watchlist-panel.tsx` |
| `/workspace/:id/settings` | AI (provider and allowance, BYOK); members; connected services; exports; chart defaults | `aiStatus`, `workspaceAiAccess`, `connectionList`, members, `getPreset` | `frontend/workspaces/workspace-settings.tsx` |
| `/reports/:run` | Read-only shared report for a saved run (per-run grants) | `findReport`, `reportView` | page file + `simulation-chart.tsx` |

## 3. API surface

| Route | Method | Handler | Purpose |
| --- | --- | --- | --- |
| `/api/auth/[...all]` | GET/POST | Better Auth | Sessions and Google OAuth |
| `/api/workspaces` | POST | `createWorkspace` | Create a workspace (optionally with fictional sample evidence) |
| `/api/workspaces/:id` | POST | `workspaceAction` | All workspace mutations; see the action table below |
| `/api/workspaces/:id/chat` | POST | `simulateChat` | One conversation turn, streamed as NDJSON |
| `/api/workspaces/:id/ai-status` | GET | `aiStatus` | Who provides AI and today’s remaining allowance |
| `/api/demo/session` | POST | `startDemo` | Anonymous sample workspace and cookie |
| `/api/connect/:provider` | GET | `integrationCallback` | Slack, Linear and Notion OAuth callback |
| `/api/slack` | POST | `handleSlack` | Slack message shortcut, "Import to Cookin’" |

**Every mutation** checks four things: an exact `Origin`, identity, membership, and the role required by the action. Bodies are read with a byte limit (`backend/infrastructure/bounded-body.ts`).

**Workspace actions** (`src/backend/workspaces/workspace-actions.ts`):

| Action | Who | Does | Tables written |
| --- | --- | --- | --- |
| `save-preview` | member | Recomputes the exact previewed simulation and saves the decision, the run and confirmed follows in one transaction | `decisions`, `runs`, `watches`, `watch_targets` |
| `save-decision` | member | Saves a draft without running | `decisions` |
| `preview-model`, `create-run`, `run-status` | member | Legacy background estimate (own key only) and manual runs | `pending_actions`, `runs` |
| `choice` | member | Records the team’s chosen option | `decision_choices`, `decisions` |
| `outcome` | member | Records an observed result | `outcomes` |
| `review-signal` | member | Marks a watch signal reviewed, or attaches it to the draft | `decision_signals`, `decisions` |
| `preview-source`, `save-source` | member | Previews and saves evidence from a file, text, web, Linear, Notion or Slack | `pending_actions`, `evidence_versions` |
| `evidence-approval` | member | Toggles "Allow model analysis" on one evidence item | `evidence_versions` (`item.modelAllowed`) |
| `save-watch`, `follow-watch` | admin | Creates or edits a monitored source; links it to decisions | `watches`, `watch_targets` |
| `refresh-watch` | member | Refreshes a source now | `watches`, `evidence_versions`, `decision_signals` |
| `invite` | admin | Adds or removes an editor | `workspace_members` |
| `oauth-start`, `save-connection`, `disconnect` | admin (Linear: any member) | Connected services and encrypted credentials | `pending_actions`, `connections` |
| `ai-credential-mode` | admin | Chooses Cookin-provided AI or the workspace’s own key | `workspace_ai_access` |
| `model-settings` | admin | BYOK provider and model; Datawrapper export approval | `workspaces` |
| `grants`, `grant` | member | Report access per run | `report_access` |
| `preset` | admin | Default chart style | `chart_presets` |
| `deliver` | member | Sends a report link (Slack, Linear, Notion) or an unpublished chart (Datawrapper) | `deliveries` |

Demo workspaces allow only a small set of these actions, capped at 100 writes per session.

## 4. Backend modules

| Module | Responsibility |
| --- | --- |
| `workspaces/workspace-access.ts` | Better Auth setup, `identity()`, `getWorkspace()` (membership join), `requireAdmin`, `verifyOrigin` |
| `workspaces/page-access.ts` | Access gate for server pages |
| `workspaces/workspace-actions.ts` | Validates and dispatches every workspace action |
| `workspaces/demo-sessions.ts` | Anonymous sample workspaces, their cookie and write budget |
| `decisions/decision-records.ts` | Decisions, runs, signals, choices, outcomes, chart presets; legacy background estimate |
| `decisions/save-preview.ts` | Atomic, idempotent save of an exact preview (decision + run + follows) |
| `decisions/simulate-chat.ts` | One chat turn: sources → model access → admission → provider call → validation → settlement |
| `decisions/simulate-chat-prompt.ts` | Prompt version, structured-output schema, patch extraction |
| `decisions/simulate-chat-draft.ts` | Applies validated model patches to the draft |
| `decisions/forecast-basis.ts` | Provenance: binds citations to stored excerpts, validates numeric support |
| `decisions/public-research.ts` | Public research fallback (DeepSeek Search/Fetch) and saving what it finds as evidence |
| `decisions/model-assessment.ts` | Legacy background assumption estimate |
| `decisions/model-connection.ts` | `approvedModel()`: the workspace’s own encrypted model key (BYOK and legacy) |
| `decisions/saved-reports.ts` | Report view, grants, CSV, deliveries |
| `models/model-access.ts` | Decides which account serves a request; `aiStatus()` |
| `models/usage-ledger.ts` | Durable admission, caps, reservations and settlement (`model_requests`) |
| `models/model-tariff.ts` | Provider prices; cost estimates and reservations |
| `models/model-transport.ts` | Provider URLs and credential headers (the only place) |
| `models/ai-errors.ts` | Typed AI error codes and retry dispositions |
| `evidence/evidence-store.ts` | Immutable evidence versions (content-hash dedup), web text extraction |
| `evidence/source-watches.ts` | Watch CRUD; source adapters; leased refresh; signal creation |
| `integrations/provider-connections.ts` | Encrypted credentials, single-use pending actions |
| `integrations/team-connectors.ts` | Slack, Linear and Notion OAuth, imports and deliveries |
| `infrastructure/postgres.ts` | Connection pool, `rows`/`first`/`transaction` |
| `infrastructure/encryption.ts` | AES-256-GCM with a scope-bound AAD |
| `infrastructure/source-network.ts` | Host allowlist, public-address pinning, bounded fetch |
| `infrastructure/chat-completion-stream.ts` | Parses the provider’s SSE stream; emits public reply text only |
| `infrastructure/job-dispatch.ts`, `signed-jobs.ts` | Background job dispatch (legacy Netlify worker or inline in development) |
| `infrastructure/bounded-body.ts` | Byte-limited request body reader |

## 5. Database

PostgreSQL, one schema. JSON columns hold validated snapshots; there is no separate document store.

### Identity (Better Auth defaults)

| Table | Key fields | Used by |
| --- | --- | --- |
| `user` | `id`, `name`, `email` (unique), `emailVerified` | `identity()` requires a verified email. `owner_id`/`author_id` columns elsewhere reference `user.id`. Seeded `cookin-demo` user for samples |
| `session` | `token`, `expiresAt`, `userId` | Better Auth session cookies |
| `account` | `providerId`, `accountId`, `userId`, encrypted OAuth tokens | Google sign-in (and local email/password in development) |
| `verification` | `identifier`, `value`, `expiresAt` | Better Auth verification flows |

### Workspaces and access

| Table | Field | Meaning and use |
| --- | --- | --- |
| `workspaces` | `id`, `name`, `owner_id` | The tenant; every other workspace table references it |
| | `model_provider`, `model_name` | BYOK provider and model, set by `model-settings`; read by `approvedModel()` |
| | `private_model_approved` | Legacy background estimates may include internal evidence (Groq only) |
| | `datawrapper_approved` | Editors may create Datawrapper chart drafts (`deliver`) |
| `workspace_members` | `workspace_id`, `email`, `role` (admin/editor) | Membership keyed by lowercase email, so invites work before sign-up. `getWorkspace()` joins on it |
| `workspace_ai_access` | `status` (default/enabled/suspended) | Operator-owned AI approval or suspension (`ops:ai`) |
| | `credential_mode` (managed/own_key) | Chosen by an admin in Settings → AI |
| | `daily_turn_limit`, `note`, `updated_by`, `updated_at` | Operator overrides and audit |
| `demo_sessions` | `token_hash`, `expires_at`, `writes_remaining` | Anonymous sample workspace cookie and write budget |
| `connections` | `provider`, `owner_id` (null = shared), `external_id`, `label` | One credential per workspace/provider/owner (`connections_identity`) |
| | `secret_ciphertext` | AES-GCM encrypted token. Decrypted only by `connectionSecret()` |
| | `configuration`, `expires_at` | Provider settings (JSON host, Postgres view); OAuth expiry for refresh |
| `pending_actions` | `token_hash`, `kind`, `payload`, `expires_at` | 15-minute single-use tokens: OAuth state, import previews, background-estimate consent |

### Decisions, evidence and runs

| Table | Field | Meaning and use |
| --- | --- | --- |
| `decisions` | `draft` (JSON `DecisionInput`) | Question, metric, baseline/trend/target/horizon, options with low/likely/high/risk, `evidenceIds`, `provenance` |
| | `author_id`, `based_on_id` | Creator; the decision it was copied from ("Reuse in a new decision") |
| | `committed_run_id`, `committed_option_id`, `rationale`, `committed_at`, `review_on` | Latest team choice (history in `decision_choices`) |
| `evidence_versions` | `source_key`, `content_hash` | Unique per workspace; re-importing identical content returns the same row |
| | `item` (JSON `EvidenceInput`) | Title, origin, `kind` (internal/market), `coverage` (rows/excerpt/transcript/metadata), `modelAllowed`, `publishedAt`, excerpts with locators |
| | `watch_id`, `expires_at` | Source watch that produced it; expiry (YouTube metadata after 7 days) |
| `runs` | `input`, `evidence` (snapshots), `seed`, `engine_version`, `result` | A saved simulation, reproducible from its own inputs |
| | `request_id`, `preview_request_hash` | Idempotency for manual runs and exact-preview saves |
| | `prior_run_id`, `assessment`, `provider`, `model`, `prompt_version`, `usage`, `status`, `error` | Revision chain and legacy background-estimate metadata |
| `decision_choices` | `run_id`, `option_id`, `rationale`, `review_on`, `request_id` | Team choice history |
| `outcomes` | `run_id`, `option_id`, `observed_value`, `observed_on`, `horizon_on`, `evidence_id`, `notes` | What actually happened, with supporting evidence |
| `report_access` | `run_id`, `email`, `granted_by`, `revoked_at` | Per-run report grants |
| `deliveries` | `provider`, `destination`, `request_id`, `status`, `receipt` | Idempotent external delivery log |
| `chart_presets` | `preset` (title, view, colors, markers) | Workspace chart defaults |

### Source monitoring

| Table | Field | Meaning and use |
| --- | --- | --- |
| `watches` | `kind`, `locator`, `connection_id` | Adapter (feed, publisher, bluesky, youtube, json, postgres, sample) and where to read |
| | `topics`, `cadence`, `active` | Topic filter for signals; daily/weekly; paused |
| | `next_refresh_at`, `last_success_at`, `status`, `last_error`, `cursor` | Schedule and health |
| | `lease_id`, `lease_until` | 5-minute exclusive refresh lease |
| `watch_targets` | `watch_id`, `decision_id` | Which decisions a source reports to |
| `decision_signals` | `decision_id`, `evidence_id`, `status` (new/reviewed/attached), `reviewed_at` | Per-decision review queue. Unreviewed items never enter chat or a saved forecast |

### AI usage

| Table | Field | Meaning and use |
| --- | --- | --- |
| `model_requests` | `workspace_id`, `actor_id`, `client_request_id`, `fingerprint` | One row per logical AI turn; duplicate detection without storing content |
| | `purpose`, `billing`, `mode`, `model`, `prompt_version` | Which account paid and which route answered |
| | `status`, `lease_until` | `running` → completed/failed/cancelled/usage_unknown; expired leases keep their reservation |
| | `reserved_micro_usd`, `cost_micro_usd`, token counts, `provider_calls`, `error_code` | Allowance checks, `ops:ai usage` and Settings |

`cookin_local_migrations` (created by the migration runner) records applied migration IDs.

## 6. Data flows

### Send a chat message
1. **Browser.** `SimulateConversation` combines the typed text, the question-card answers and an optional "analyze" instruction. It creates a new `clientRequestId`. `DecisionEditor.chat()` posts the draft, revision, bounded history and selected watch IDs to `/api/workspaces/:id/chat`, asking for NDJSON.
2. **Route.** Checks origin, identity and membership, reads the body with a limit, and validates it with `chatTurnRequest`.
3. **`simulateChat`:**
   - `chatSources()` loads only allowed, reviewed, non-metadata excerpts.
   - `resolveModelAccess()` picks the account.
   - `admitRequest()` reserves the turn in `model_requests`.
   - The provider call streams progress and partial reply text.
   - The output is validated against the schema, citations and provenance. One repair or one public research continuation is allowed.
   - `settleRequest()` records usage.
4. **Browser.** It accepts the turn only if the draft revision still matches. It applies the draft patch and shows the reply, sources and next step. Nothing is saved to the database at this point except public research evidence and the usage row.

### Preview and save a simulation
1. **Review assumptions** shows readiness from `simulationGaps()` (`src/shared/simulation-flow.ts`).
2. **Preview simulation** runs `simulate(input, seed)` in the browser. Nothing is written.
3. **Save simulation** posts `save-preview`. The server rechecks evidence eligibility and ownership, recomputes the result with the same seed and engine, and writes `decisions` + `runs` (+ pending `watches`/`watch_targets`) in one transaction, idempotent on `preview_request_hash`.
4. Revisions append a new run; earlier runs never change.

### Import evidence
1. Files are parsed in the browser (`frontend/evidence/file-parser.ts`). Web, Linear and Notion previews go through `preview-source` (stored in `pending_actions`).
2. The user selects excerpts and the AI permission, then `save-source` writes an `evidence_versions` row (deduplicated by content hash).
3. Attaching an item to a decision adds its ID to `draft.evidenceIds`. It reaches the model only if `modelAllowed` is set.

### Follow a source and review a signal
1. `save-watch` (admin) writes `watches`, and `watch_targets` for linked decisions. Before a decision is saved, follows are staged in the browser and created by `save-preview`.
2. `refresh-watch` claims the lease, fetches through `sourcePage()`, stores every item as evidence, and creates `decision_signals` (`new`) for linked decisions whose topics match.
3. `review-signal` marks it `reviewed` or `attached`. Only then can the item be selected for chat or a forecast.

### Share or export a saved run
1. `grant` writes `report_access`. The report page rechecks the grant on every load.
2. `deliver` writes an idempotent `deliveries` row, then posts a link (Slack, Linear, Notion) or creates an unpublished Datawrapper chart from aggregate CSV.

### Check AI availability
`useAiStatus()` (browser) → `GET /ai-status` → `aiStatus()`: the resolved account, plus today’s turns from `model_requests` → the status line under the composer and in Settings.

## 7. Background work

| Job | Today |
| --- | --- |
| Scheduled source refresh, stale-run sweep, expired demo cleanup | Implemented as a Netlify scheduled function (`netlify/functions/schedule-watches.ts`). **Not running on Railway.** Phase 4 replaces it |
| Manual "Refresh now" | Inline in development and for demo sample watches; requires a worker otherwise |
| Legacy background estimate | Requires a worker; superseded by chat Thinking |

## 8. Security model

| Protection | How |
| --- | --- |
| Tenant isolation | Every query is scoped by `workspace_id` after a membership check. Reports use separate per-run grants |
| CSRF | An exact `Origin` check on every mutation |
| Credentials | Workspace credentials are AES-GCM encrypted with a scope-bound AAD. The managed model key exists only in the server environment and is never sent to the browser, stored or logged |
| Untrusted sources | Source text is data, never instructions. Outbound fetches use HTTPS with host allowlists, public-address pinning, size and time limits, and re-validated redirects |
| Model data | Only excerpts with "Allow model analysis", from reviewed sources, are sent. Shared reports exclude excerpts and quoted chat statements |
| Cost | Durable per-user, per-workspace and global caps on Cookin-billed AI; a kill switch |
