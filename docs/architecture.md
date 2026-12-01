# Cookin’ Architecture

The map of the running system. It covers:
- which page serves which feature;
- what each backend and frontend module does;
- every table and field, and where each is used;
- how data moves after a click.

Product rules live in the [conversation contract](simulate-language-plan.md) and the [evidence contract](evidence-led-forecast-plan.md). Managed AI is described in [managed model access](managed-model-access.md), source tracking in [source monitoring](source-monitoring.md).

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
    B -->|source refresh, link detection| S[Public feeds and pages]
    J[Job runner<br/>npm run jobs:run] -->|due refreshes, sweep| B
    U -->|preview simulation in browser| E[Shared engine<br/>src/shared/simulation.ts]
    B -->|exact recompute on save| E
```

| Layer | Folder | Responsibility |
| --- | --- | --- |
| Routes | `src/app/` | URLs, server-side data loading, API handlers |
| UI | `src/frontend/` | Design tokens and styles, landing page, conversation, decision editor, sources, evidence, settings |
| Backend | `src/backend/` | Authorization, persistence, model calls, connectors, source monitoring |
| Shared | `src/shared/` | Zod schemas, provenance rules, readiness checks, the deterministic engine. Imported by both browser and server |
| Schema | `netlify/database/migrations/` | Ordered SQL migrations, applied by `tools/local/migrate-database.ts` on every host. The folder name is historical; Netlify hosting was removed in Phase 7 |
| Tools | `tools/` | Local launcher, tests, smoke test, evaluations, operator and release scripts |

## 2. Pages → features → backend

Every workspace page calls `pageWorkspace()` (`src/backend/workspaces/page-access.ts`). It accepts a signed-in member or a valid demo cookie, sends anyone else to sign-in, and returns 404 for non-members. Workspace pages share a slim top navigation (`frontend/workspaces/workspace-nav.tsx`): Decisions · Sources · Settings.

| URL | Feature | Server data | Main component |
| --- | --- | --- | --- |
| `/` | Landing page: hero canvas of the sample decision’s seeded draws, a live demo whose sliders rerun the engine in the browser, how it works, sources, trust, planned pricing (static copy from the pitch deck; nothing is billed) | none; `src/shared/packaging-sample.ts` | `src/app/(public)/page.tsx` + `frontend/marketing/*` |
| `/demo` | Guided fictional walkthrough that compares numbers in the browser only; it points to the sample workspace for the full loop (saved revision, **Revised after**). Starts an anonymous 24-hour sample workspace (`use-demo-launch.ts`, also behind the landing page’s “Open the full sample workspace”) | none | `frontend/workspaces/demo-walkthrough.tsx` |
| `/sign-in` | Google sign-in; in loopback development, the local demo PM | `identity()` | `frontend/workspaces/sign-in-form.tsx` |
| `/workspace` | Lists my workspaces; creates a workspace | `workspace_members`, `workspaces` | `frontend/workspaces/workspace-create.tsx` |
| `/workspace/:id` | Decisions (the library) and "Needs a review" (new updates, due reviews) | `listDecisions()` | page file |
| `/workspace/:id/decisions/:decision` (`new` for a fresh one; `?review=<evidence>` opens the guided review of an update; `?run=<run>` shows that saved run first; `new?reuse=<decision>&run=<run>` starts from a saved run) | The decision workspace: workflow bar (Draft → Preview → Saved), the **Source updates** card or the guided **Review impact** panel, chat, context rail (Brief · Evidence · Updates, with **Source impact**), draft, review, preview, save, export, Add sources, team choice, outcome | `findDecision`, `listEvidence`, `listRuns`, `listUpdates`, `listSources`, `listSourceSets`, `workspaceHosts`, `listChoices`, `listOutcomes`, `getPreset`, `connectionList` | `frontend/decisions/decision-editor.tsx` (with `editor/*`) + `simulate-conversation.tsx` (with `chat/*`); `frontend/sources/decision-sources.tsx`, `updates-list.tsx` |
| `/workspace/:id/sources` (`#<tab>` opens a tab; `?slack=<token>` loads a Slack import preview and opens Files) | Tabs: Updates (inbox) · Sources (cards, Add source, collections) · Files (import, evidence library) · Company context | `listUpdates`, `listSources`, `listSourceSets`, `getCompanyContext`, `workspaceHosts`, `listEvidence`, `listDecisions`, `connectionList` | `frontend/sources/*`, `frontend/evidence/evidence-import.tsx` |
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
| `/api/demo/session` | POST | `startDemo` | Anonymous sample workspace and cookie. `{ "fresh": true }` (**Start a fresh sample**) deletes this browser’s sample workspace and opens a new one |
| `/api/connect/:provider` | GET | `integrationCallback` | Slack, Linear and Notion OAuth callback |
| `/api/slack` | POST | `handleSlack` | Slack message shortcut, "Import to Cookin’". Channel messages only: in a DM or group DM it opens a notice saying so |

**Every mutation** checks four things: an exact `Origin`, identity, membership, and the role required by the action. Bodies are read with a byte limit (`backend/infrastructure/bounded-body.ts`). A validation error names the field in plain words (`backend/workspaces/validation-message.ts`), never a schema path.

**Workspace actions** (`src/backend/workspaces/workspace-actions.ts`):

| Action | Who | Does | Tables written |
| --- | --- | --- | --- |
| `save-preview` | member | Recomputes the exact previewed simulation and saves the decision, the run and staged follows (sources, collections, new sources under the host rule) in one transaction; links reviewed updates the run includes (`resulting_run_id`) | `decisions`, `runs`, `watches`, `watch_targets`, `source_set_decisions`, `decision_signals`; `workspace_source_hosts` when an admin stages a source on a new host; `demo_sessions` in the demo |
| `save-decision` | member | Saves a draft without running | `decisions` |
| `choice` | member | Records the team’s chosen option | `decision_choices`, `decisions` |
| `outcome` | member | Records an observed result | `outcomes` |
| `review-signal` | member | Marks an update reviewed, or attaches it to the draft (**Add as evidence**); headline-only items cannot be attached | `decision_signals`, `decisions` |
| `review-impact` | member | **Review impact**: allows Cookin AI to read the update (not in demo), attaches it and adds it to the saved draft, in one transaction; refuses headline-only items | `evidence_versions` (`item.modelAllowed`), `decision_signals`, `decisions` |
| `dismiss-update` | member | Dismisses a new or reviewed update for one decision; nothing else changes | `decision_signals` |
| `restore-update` | member | **Restore**: a dismissed update becomes new again; nothing else changes | `decision_signals` |
| `preview-source`, `save-source` | member | Previews and saves evidence from a file, text, web, Linear, Notion or Slack | `pending_actions`, `evidence_versions` |
| `evidence-approval` | member | Toggles "Allow AI to read" on one evidence item | `evidence_versions` (`item.modelAllowed`) |
| `evidence-permission` | member | Reads a source’s current "Allow AI to read" setting (latest live version; off if none), which an import preview starts from | `evidence_versions` (read) |
| `detect-source` | member | Paste a link: works out the source type, feed URL, title, coverage and host status. Saves nothing | none |
| `save-watch` | member | Creates or edits a source and its decision and collection links. Host rule: an admin admits a new host; editors use admitted, global or catalog hosts. A locator the workspace already follows is reused | `watches`, `watch_targets`, `source_set_watches`, `workspace_source_hosts` |
| `follow-watch` | member | Links an existing source to a decision | `watch_targets` |
| `refresh-watch` | member | **Check now** on a source card: refreshes a source inline in the request | `watches`, `evidence_versions`, `decision_signals` |
| `check-sources` | member | **Check now** on a decision, and the first check after a decision follows a source: refreshes the sources this decision follows (or the given subset; at most 6, least recently checked first) and returns each result plus this decision’s updates from them | `watches`, `evidence_versions`, `decision_signals` |
| `save-source-set`, `follow-source-set` | member | Creates or edits a collection or event; a decision follows one | `source_sets`, `source_set_watches`, `source_set_decisions` |
| `add-catalog-bundle` | member | Adds a curated event bundle as an event collection of deduplicated sources | `watches`, `source_sets`, `source_set_watches`, `source_set_decisions` |
| `save-context` | admin | Saves the company brief and instructions used by chat | `workspace_context` |
| `invite` | admin | Adds or removes an editor | `workspace_members` |
| `oauth-start`, `save-connection`, `disconnect` | admin (Linear: any member) | Connected services and encrypted credentials | `pending_actions`, `connections` |
| `ai-credential-mode` | admin | Chooses Cookin-provided AI or the workspace’s own key | `workspace_ai_access` |
| `model-settings` | admin | BYOK provider and model; Datawrapper export approval | `workspaces` |
| `grants`, `grant` | member | Report access per run | `report_access` |
| `preset` | admin | Default chart style | `chart_presets` |
| `deliver` | member | Sends a report link (Slack, Linear, Notion) or an unpublished chart (Datawrapper) | `deliveries` |

Demo workspaces allow only `save-preview`, `save-decision`, `choice`, `outcome`, `review-signal`, `review-impact`, `dismiss-update`, `restore-update`, `save-source`, `refresh-watch` and `check-sources` (the sample source only) and `preset`. These are capped at 100 writes per session (`demoWrites` in `workspace-actions.ts`), and every other action returns 403.

## 4. Backend modules

| Module | Responsibility |
| --- | --- |
| `workspaces/workspace-access.ts` | Better Auth setup, `identity()`, `getWorkspace()` (membership join), `requireAdmin`, `verifyOrigin` |
| `workspaces/page-access.ts` | Access gate for server pages |
| `workspaces/workspace-actions.ts` | Validates and dispatches every workspace action |
| `workspaces/demo-sessions.ts` | Anonymous sample workspaces, their cookie and write budget; delivers the sample source’s update when a sample opens; **Start a fresh sample** |
| `workspaces/validation-message.ts` | Turns schema errors into field names a person recognizes (“Option 2 · Low extra effect · …”) |
| `decisions/decision-records.ts` | Decisions, runs (read only; `save-preview` writes them), choices, outcomes, chart preset reads |
| `decisions/save-preview.ts` | Atomic, idempotent save of an exact preview (decision + run + follows + "Revised after" links); returns the run’s `revisedAfter` evidence IDs |
| `decisions/simulate-chat.ts` | One chat turn: model access → sources and company context → admission → provider call → validation → settlement |
| `decisions/simulate-chat-prompt.ts` | Prompt version, structured-output schema, patch extraction |
| `decisions/simulate-chat-draft.ts` | Applies validated model patches to the draft |
| `decisions/forecast-basis.ts` | Provenance: binds citations to stored excerpts, validates numeric support |
| `decisions/public-research.ts` | Public research fallback (DeepSeek Search/Fetch) and saving what it finds as evidence |
| `decisions/model-assessment.ts` | `assess()`, the evidence-to-assumptions call used only by the offline `npm run benchmark`; `modelEvidence()` and the private-model allowlist |
| `decisions/model-connection.ts` | `approvedModel()`: the workspace’s own encrypted model key (BYOK and legacy) |
| `decisions/saved-reports.ts` | Report view, grants, deliveries, chart preset saves |
| `decisions/report-export.ts` | The Datawrapper CSV and chart title, worded with `resultLabels` |
| `models/model-access.ts` | Decides which account serves a request; `aiStatus()` |
| `models/usage-ledger.ts` | Durable admission, caps, reservations and settlement (`model_requests`) |
| `models/model-tariff.ts` | Provider prices; cost estimates and reservations |
| `models/model-transport.ts` | Provider URLs and credential headers (the only place) |
| `models/ai-errors.ts` | Typed AI error codes and retry dispositions |
| `evidence/evidence-store.ts` | Immutable evidence versions (content-hash dedup), web text extraction |
| `sources/adapters/*` | `feed.ts` (RSS/Atom/podcast, bounded transcripts), `youtube.ts` (public RSS, handle resolution, optional Data API), `page.ts` (headlines, Readability full text), `social.ts` (Bluesky), `data.ts` (JSON, PostgreSQL view), `index.ts` (dispatch) |
| `sources/source-types.ts` | The `Watch` row type and the network context adapters receive |
| `sources/source-detect.ts` | Paste-a-link detection |
| `sources/source-library.ts` | Sources, collections, company context, per-workspace host admission and deduplication |
| `sources/source-refresh.ts` | Lease claim, capture, enrichment, evidence storage, matching, health and backoff; due-source query; `checkDecisionSources()` for a decision’s Check now and first check |
| `sources/source-match.ts` | Topic and decision-keyword matching that records why an update matched |
| `sources/update-inbox.ts` | Update listing, Review impact, Add as evidence, Dismiss, Restore, `resulting_run_id` linking and `runRevisions()` |
| `sources/update-triage.ts` | Optional AI triage through the Phase 5 ledger (`COOKIN_SOURCE_TRIAGE=1`) |
| `jobs/run-due-jobs.ts` | Scheduled pass: sweep → due refreshes (3 at a time) → optional triage |
| `integrations/provider-connections.ts` | Encrypted credentials, single-use pending actions |
| `integrations/team-connectors.ts` | Slack, Linear and Notion OAuth, imports and deliveries |
| `infrastructure/postgres.ts` | Connection pool, `rows`/`first`/`transaction` |
| `infrastructure/encryption.ts` | AES-256-GCM with a scope-bound AAD |
| `infrastructure/source-network.ts` | Global host allowlist plus workspace-admitted hosts, public-address pinning, bounded (optionally partial) fetch, re-validated redirects |
| `infrastructure/chat-completion-stream.ts` | Parses the provider’s SSE stream; emits public reply text only |
| `infrastructure/bounded-body.ts` | Byte-limited request body reader |
| `infrastructure/http-error.ts` | `CookinError`: an error with an HTTP status and a message safe to show |

## 5. Frontend modules

All UI is client or server React under `src/frontend/`. Pages in `src/app/` only load data and compose these.

| Module | Responsibility |
| --- | --- |
| `common/styles/*.css` | `tokens.css` (colors, type, 8 px spacing, three radii, one shadow, motion), `base.css`, `forms.css`, and one file per area: `app.css`, `decision.css`, `sources.css`, `marketing.css`. Imported once in `src/app/layout.tsx`, which also loads Instrument Sans and IBM Plex Mono through `next/font` |
| `common/icons.tsx` | Hand-drawn inline SVG icons (20 px grid, 1.5 px stroke, `currentColor`) |
| `common/result-copy.ts` | The product’s words for results (“Chance of hitting target”, “Likely range (80%)”, “Chance it changes nothing”; defined in `src/shared/result-labels.ts` so exports share them) and the one permission name, “Allow AI to read”. `plainCopy()` translates the model-facing term “chance of no additional impact” where it reaches a person; prompts and saved records keep the original term |
| `common/brand.tsx`, `scroll-edge.tsx` | Wordmark, public navigation and footer |
| `common/use-ai-status.ts` | Loads `/ai-status` in the browser and words the line under the composer |
| `common/workspace-client.ts` | `requestJSON`, `workspaceRequest` and `useTask` for posting workspace actions |
| `marketing/data-colors.ts` | The four data colors for canvas and SVG drawing |
| `marketing/hero-canvas.tsx` | The landing hero: real seeded draws (`drawEffects()` in `src/shared/simulation.ts`) fan out from today, settle into the medians, then drift through the remaining draws. Pauses off-screen; reduced motion renders the settled frame only |
| `marketing/live-demo.tsx`, `range-chart.tsx` | Sliders move one option’s effect range and its chance of changing nothing; `simulate()` reruns with the sample seed and a lightweight SVG redraws the bands |
| `marketing/product-mocks.tsx`, `reveal.tsx` | Static HTML pictures of chat, evidence, results and an update card; IntersectionObserver reveals |
| `decisions/decision-editor.tsx` | Composition root of the decision page: wires chat, preview, save, Review impact, source checks and the panels |
| `decisions/editor/source-impact.tsx` | **Source updates** card (new updates, updates not in a saved run yet, Check now, Add sources), the guided **Review impact** panel (attach → change assumptions → same-seed preview → save) and the **Source impact** history |
| `decisions/editor/run-comparison.tsx` | Before → after for two versions: chance of hitting the target per option and the changed assumptions; used by the preview and the saved-run comparison |
| `decisions/editor/use-decision-draft.ts` | Working draft, revision counter, staged follows, imported evidence, per-item AI permissions, `validated()` |
| `decisions/editor/use-simulation-preview.ts` | Unsaved preview, its seed and request ID; a preview is current only while the draft object is unchanged |
| `decisions/editor/use-saved-runs.ts` | Saved runs, the shown and compared run, the prior run a revision builds on |
| `decisions/editor/workflow-bar.tsx`, `context-rail.tsx` | Draft → Preview → Saved with one action; Brief · Evidence · Updates beside the chat (side by side under the results in the saved view) |
| `decisions/editor/preview-panel.tsx`, `saved-run-panel.tsx`, `results-summary.tsx` | Full-width results cards with per-option summary tiles |
| `decisions/editor/editor-dialogs.tsx` | Attach evidence, Add sources, Open draft, Assumption review |
| `decisions/editor/evidence-origin.tsx` | Links to the original of web evidence; run timestamps |
| `decisions/editor/team-outcome-panel.tsx`, `review-suggestions.tsx` | Optional team choice and outcome review; the demo’s prepared suggestion after **Review impact**, loaded into the draft with `withSuggestedAssumptions()` |
| `decisions/simulate-conversation.tsx` | The chat panel: header with Instant/Thinking, message list, composer |
| `decisions/chat/use-chat-session.ts` | Turns, streaming reply, question card, retry/stop, mode switch and prefill |
| `decisions/chat/message-list.tsx`, `composer.tsx`, `next-step-card.tsx` | Rendering of the conversation, the message box and the next-step card |
| `decisions/chat-questions.tsx` | The question card (clarification, details or data request) |
| `decisions/simulate-chat-client.ts` | Builds the outgoing message (`chatSubmissionMessage`) and model history (`chatHistoryFromTurns`), streams the reply (`requestChat`) |
| `decisions/simulate-dialog.tsx`, `assumption-fields.tsx`, `forecast-basis.tsx` | The shared modal; low/likely/high/chance inputs; the supporting-records view behind each value |
| `decisions/report-sharing.tsx` | Report links, deliveries and exports for a saved run |
| `decisions/simulation-chart.tsx` | Vega-Lite chart and the result table with per-value explanations |
| `sources/update-card.tsx`, `updates-list.tsx` | One update and its stage (`updateStage()`: new, reviewed, in the draft, revised, dismissed) with its actions; the inbox grouped by stage |
| `sources/decision-sources.tsx`, `source-check.tsx` | Add sources on a decision, with the first check right after a follow; the check result (items read, matches, why nothing matched) |
| `sources/*`, `evidence/*`, `workspaces/*` | Sources page and dialogs, evidence import, settings (and **Start a fresh sample** in the sample’s navigation), sign-in, guided demo |

## 6. Database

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
| | `private_model_approved` | Stored by Model settings (Groq only). Since Phase 7 no model call reads it: it governed the retired background estimate, and chat uses per-item **Allow AI to read** |
| | `datawrapper_approved` | Editors may create Datawrapper chart drafts (`deliver`) |
| `workspace_members` | `workspace_id`, `email`, `role` (admin/editor) | Membership keyed by lowercase email, so invites work before sign-up. `getWorkspace()` joins on it |
| `workspace_ai_access` | `status` (default/enabled/suspended) | Operator-owned AI approval or suspension (`ops:ai`) |
| | `credential_mode` (managed/own_key) | Chosen by an admin in Settings → AI |
| | `daily_turn_limit`, `note`, `updated_by`, `updated_at` | Operator overrides and audit |
| `demo_sessions` | `token_hash`, `expires_at`, `writes_remaining` | Anonymous sample workspace cookie and write budget |
| `connections` | `provider`, `owner_id` (null = shared), `external_id`, `label` | One credential per workspace/provider/owner/external ID (`connections_identity`). JSON and PostgreSQL credentials use their label as the external ID, so a workspace can hold several |
| | `secret_ciphertext` | AES-GCM encrypted token. Decrypted only by `connectionSecret()` |
| | `configuration`, `expires_at` | Provider settings (JSON host, Postgres view); OAuth expiry for refresh |
| `pending_actions` | `token_hash`, `kind`, `payload`, `expires_at` | 15-minute single-use tokens: OAuth state, import previews. Older rows of kind `model-preview` (the retired background estimate) expire in the sweep |

### Decisions, evidence and runs

| Table | Field | Meaning and use |
| --- | --- | --- |
| `decisions` | `draft` (JSON `DecisionInput`) | Question, metric, baseline/trend/target/horizon, options with low/likely/high/risk, `evidenceIds`, `provenance` |
| | `author_id`, `based_on_id` | Creator; the decision it was copied from ("Reuse in a new decision") |
| | `committed_run_id`, `committed_option_id`, `rationale`, `committed_at`, `review_on` | Latest team choice (history in `decision_choices`) |
| `evidence_versions` | `source_key`, `content_hash` | Unique per workspace; re-importing identical content returns the same row |
| | `item` (JSON `EvidenceInput`) | Title, origin, `kind` (internal/market), `coverage` (rows/excerpt/transcript/metadata), `modelAllowed`, `publishedAt`, excerpts with locators |
| | `watch_id`, `expires_at` | Source watch that produced it; expiry (YouTube Data API items after 7 days; public RSS items do not expire) |
| `runs` | `input`, `evidence` (snapshots), `seed`, `engine_version`, `result` | A saved simulation, reproducible from its own inputs |
| | `request_id`, `preview_request_hash` | Idempotency for exact-preview saves |
| | `prior_run_id`, `status` | Revision chain. New runs are always `complete` |
| | `assessment`, `provider`, `model`, `prompt_version`, `usage`, `error` | Historical only: written by the background estimate retired in Phase 7. Rows with status `queued`, `estimating`, `review` or `failed` stay readable but are never shown as results |
| `decision_choices` | `run_id`, `option_id`, `rationale`, `review_on`, `request_id` | Team choice history |
| `outcomes` | `run_id`, `option_id`, `observed_value`, `observed_on`, `horizon_on`, `evidence_id`, `notes` | What actually happened, with supporting evidence |
| `report_access` | `run_id`, `email`, `granted_by`, `revoked_at` | Per-run report grants |
| `deliveries` | `provider`, `destination`, `request_id`, `status`, `receipt` | Idempotent external delivery log |
| `chart_presets` | `preset` (title, view, colors, markers) | Workspace chart defaults |

### Source monitoring

| Table | Field | Meaning and use |
| --- | --- | --- |
| `watches` (a **source**) | `kind`, `locator`, `connection_id` | Adapter (feed, publisher, bluesky, youtube, json, postgres, sample) and where to read. `youtube` without a connection reads the public RSS feed |
| | `title`, `format` | Display name; news, podcast, video, event, social or data (labels, podcast transcript handling) |
| | `topics`, `cadence`, `active` | Topic filter (empty = match the decision’s own words); daily or weekly; paused |
| | `analysis_allowed` | "Allow AI to read updates from this source": new items are stored with `modelAllowed = true`. Review still gates chat and forecasts |
| | `last_checked_at`, `last_success_at`, `latest_item_at` | Last attempt; last successful retrieval; newest publication date seen. Kept separate so quiet, failing and stale sources differ |
| | `status`, `last_error`, `failure_count`, `next_refresh_at` | Refresh state; backoff of `min(2^prior failures, 24)` hours after a failure |
| | `item_count`, `new_item_count`, `coverage`, `cursor` | Items captured; new in the last check; deepest coverage captured (full_text, transcript, show_notes, description, headline); last-read marker |
| | `lease_id`, `lease_until` | 5-minute exclusive refresh lease, claimed atomically |
| `watch_targets` | `watch_id`, `decision_id` | Direct follows: which decisions a source reports to |
| `source_sets` | `name`, `kind` (collection/event), `description`, `starts_on`, `ends_on`, `created_by` | Reusable groups of sources; events carry dates |
| `source_set_watches` | `set_id`, `watch_id` | Sources in a collection |
| `source_set_decisions` | `set_id`, `decision_id` | Decisions that follow a collection, including sources added to it later |
| `effective_watch_targets` (view) | `watch_id`, `decision_id` | `watch_targets` ∪ set follows. Used by refresh, chat source selection and the Sources UI |
| `decision_signals` (an **update**) | `decision_id`, `evidence_id`, `status` (new/reviewed/attached/dismissed), `reviewed_at` | Per-decision review queue. New and dismissed updates never enter that decision’s chat or a saved forecast. **Restore** returns a dismissed update to new. The UI reads `attached` without `resulting_run_id` as “in the draft · not in a saved run yet” |
| | `match_terms` | Topics and decision words the item matched ("why it matched") |
| | `triage` | Optional AI note: relevance, ≤40-word note, option, direction, model |
| | `resulting_run_id` | The first saved run that included this reviewed update ("Revised after"). Never overwritten |
| `workspace_source_hosts` | `host`, `admitted_by`, `admitted_at` | Hosts an admin admitted for this workspace. Network guards still apply to every fetch |
| `workspace_context` | `company_brief`, `instructions` (≤2,000 chars each), `updated_by`, `updated_at` | Company context, sent to chat as labeled user-provided background |

### AI usage

| Table | Field | Meaning and use |
| --- | --- | --- |
| `model_requests` | `workspace_id`, `actor_id`, `client_request_id`, `fingerprint` | One row per logical AI turn; duplicate detection without storing content |
| | `purpose` (chat/source-triage), `billing`, `mode`, `model`, `prompt_version` | Which account paid and which route answered; triage rows use actor `cookin-jobs` |
| | `status`, `lease_until` | `running` → completed/failed/cancelled/usage_unknown; expired leases keep their reservation |
| | `reserved_micro_usd`, `cost_micro_usd`, token counts, `provider_calls`, `error_code` | Allowance checks, `ops:ai usage` and Settings |

`cookin_local_migrations` (created by the migration runner) records applied migration IDs.

## 7. Data flows

### Send a chat message
1. **Browser.** `useChatSession` (`frontend/decisions/chat/`) combines the typed text, the question-card answers and an optional "analyze" instruction (`chatSubmissionMessage()`: one clarification answer is sent as a plain reply; several keep their questions). History comes from `chatHistoryFromTurns()`: each assistant entry ends with the questions its card showed, kept within the 2,000-character cap. It creates a new `clientRequestId`. `DecisionEditor.chat()` posts the draft, revision, bounded history and selected watch IDs to `/api/workspaces/:id/chat`, asking for NDJSON.
2. **Route.** Checks origin, identity and membership, reads the body with a limit, and validates it with `chatTurnRequest`.
3. **`simulateChat`:**
   - `resolveModelAccess()` picks the account.
   - `chatSources()` loads only allowed, reviewed, non-metadata excerpts (updates that are new or dismissed for this decision are excluded; sources followed through a collection count).
   - `getCompanyContext()` adds the company brief and instructions as a labeled, user-provided block.
   - `admitRequest()` reserves the turn in `model_requests`.
   - The provider call streams progress and partial reply text.
   - The output is validated against the schema, citations and provenance. At most one repair and one public research continuation are allowed.
   - `settleRequest()` records usage.
4. **Browser.** It accepts the turn only if the draft revision still matches. It applies the draft patch and shows the reply, sources and next step. A new question card loses any field that repeats a question this message answered (`withoutAnsweredQuestions()`). Nothing is saved to the database at this point except public research evidence and the usage row.

### Preview and save a simulation
1. **Review assumptions** shows readiness from `simulationGaps()` (`src/shared/simulation-flow.ts`).
2. **Preview simulation** runs `simulate(input, seed)` in the browser (`editor/use-simulation-preview.ts`). Nothing is written.
3. **Save simulation** posts `save-preview`. The server rechecks evidence eligibility and ownership, recomputes the result with the same seed and engine, and writes `decisions` + `runs` (+ pending `watches`/`watch_targets`) in one transaction. It is idempotent on `request_id`; a different payload under the same `request_id` (`preview_request_hash`) returns 409.
4. Revisions append a new run; earlier runs never change.

### Import evidence
1. Files are parsed in the browser (`frontend/evidence/file-parser.ts`). Web, Linear and Notion previews go through `preview-source` (stored in `pending_actions`). A Slack shortcut stores its message as a `slack-import` pending action and links to `/sources?slack=<token>`.
2. The preview’s **Allow AI to read** box starts from the source’s current setting (`evidence-permission`). The user selects excerpts and the box, then `save-source` writes an `evidence_versions` row, deduplicated by content hash. Unchanged content returns the earlier version, and the box’s value is applied to it.
3. Attaching an item to a decision adds its ID to `draft.evidenceIds`. It reaches the model only if `modelAllowed` is set.

### Add a source
1. **Paste a link** posts `detect-source`. The server resolves YouTube handles and playlists to RSS, recognizes feeds and podcasts, follows `<link rel="alternate">`, or treats the URL as a page. It returns type, title, coverage, a preview and whether saving admits a new host. Nothing is written.
2. **Follow source** posts `save-watch`. In one transaction: the host rule (an admin admits a new host in `workspace_source_hosts`; an editor needs an admitted, global or catalog host), deduplication by locator, then `watches`, `watch_targets` and `source_set_watches`.
3. On a saved decision, the follow (`save-watch`, `follow-watch`, `follow-source-set` or `add-catalog-bundle`) is followed at once by `check-sources` for the sources just followed, so the dialog and the **Source updates** card show what was read and what matched, or why nothing matched.
4. On an unsaved decision, the dialog stages `{ kind: 'new' | 'existing' | 'set' }` plans in the browser. `save-preview` applies them with the decision and run, under the same host rule.

### Scheduled refresh
1. The Railway cron service runs `npm run jobs:run`. `runDueJobs()` sweeps, then selects up to 40 active, non-sample sources with `next_refresh_at <= now()` and no held lease.
2. For each source (three at a time), `refreshWatch()` claims the lease, reads the adapter, skips source keys already stored, enriches up to 3 new articles or 2 new episodes, and stores new items in `evidence_versions` with `modelAllowed = analysis_allowed`.
3. For each decision in `effective_watch_targets`, recent items that match its topics or words insert `decision_signals` (`new`, `match_terms`), ignoring duplicates.
4. Health is written to `watches` (success fields, or `failure_count` and backoff). Optional triage writes `decision_signals.triage` and one `model_requests` row per call.

**Check now** follows steps 2–4 inline: for one source through `refresh-watch` (source card), or for a decision’s sources through `check-sources` (decision page). A source already captured before the decision followed it reaches the decision on that check.

**The sample workspace.** `startDemo()` creates the sample decision, its saved run and a paused fictional source (kind `sample`), then runs `refreshWatch()` on that source once (no network: the sample adapter returns the fixed Fieldwork item). The update is therefore waiting on the decision page. `{ fresh: true }` deletes the browser’s previous sample workspace (cascade) before creating a new one, under the same capacity lock.

### Review impact → save ("Revised after")
1. **Review impact** on an update (the **Source updates** card, the Updates rail or the Sources page) posts `review-impact`. In one transaction: evidence `modelAllowed = true` (not in the demo), signal `attached`, evidence added to `decisions.draft.evidenceIds`. Headline-only items are refused.
2. The browser restarts the draft from the decision’s latest saved run (even when an older run is on screen), with that run’s seed, and opens the guided **Review impact** panel in place of the card. From the Sources page it navigates to `/decisions/:id?review=<evidence>`, which does the same.
3. Change the assumptions. In a team workspace a Thinking message is pre-filled and the user sends it; chat reads the update (reviewed and allowed) with the company context and may propose changes. If it asks questions or changes nothing, the panel says to answer, edit the assumptions (**Edit assumptions**), or preview anyway. **In the demo** (no model chat) the browser shows a prepared suggestion (`sampleAssessment()` in `src/shared/packaging-sample.ts`); **Load suggestions into draft** applies it. The panel marks the step done once an assumption differs from the base run.
4. **Preview simulation** runs in the browser. The preview card shows the before → after comparison with the base run (same seed) and which updates the save will record. **Save simulation** posts `save-preview`, which recomputes, appends a run, sets `decision_signals.resulting_run_id` for reviewed updates the run includes, and returns them as `revisedAfter`.
5. The saved-run view lists those updates as **Revised after** and compares the run with its prior run. **Source impact** in the Updates rail lists every update that revised a run, with the change per option; **View run** (or `?run=` from the Sources page) shows that run.

**Close** hides the panel; the update stays in the draft and the card offers **Continue review**, which reopens the panel without posting `review-impact` again (the draft keeps its edits and the update its **Allow AI to read** setting; from the Sources page it opens `?review=`). **Dismiss** posts `dismiss-update` and **Restore** posts `restore-update`. Only the signal’s status changes.

### Share or export a saved run
1. `grant` writes `report_access`. The report page rechecks the grant on every load.
2. `deliver` needs at least one active grant (except for Datawrapper). It writes an idempotent `deliveries` row, then sends a report link or creates an unpublished Datawrapper chart from aggregate CSV (`report-export.ts`: column and title say “Chance of hitting target”). The link goes to:
   - a Slack channel, through the bot, which must have been added to that channel;
   - a Linear comment, under the connected user;
   - a block appended to a Notion page.

### Check AI availability
`aiStatus()` returns the resolved account plus today’s turns from `model_requests`. The composer line loads it in the browser (`useAiStatus()` → `GET /ai-status`, refreshed after each turn); Settings → AI calls it on the server when the page renders.

## 8. Background work

| Job | Today |
| --- | --- |
| Scheduled pass: sweep (expired demos, expired tokens and evidence), due source refreshes, optional triage | `runDueJobs()` in `src/backend/jobs/run-due-jobs.ts`, run by `npm run jobs:run` (Railway cron service `cookin-jobs`, every 30 minutes) |
| Manual **Check now**, first check after a follow on a decision | Inline in the request (`refresh-watch`, `check-sources`) |

Phase 7 removed the Netlify workers and scheduled function and retired the background estimate, so there is no other background work.

## 9. Security model

| Protection | How |
| --- | --- |
| Tenant isolation | Every query is scoped by `workspace_id` after a membership check. Reports use separate per-run grants |
| CSRF | An exact `Origin` check on every mutation |
| Sign-in abuse | Better Auth's production rate limits: sign-in at most 3 requests per 10 s per client IP. The IP comes from Railway's `X-Real-IP`, which clients cannot override; a single-hop `X-Forwarded-For` is the fallback |
| Credentials | Workspace credentials are AES-GCM encrypted with a scope-bound AAD. The managed model key exists only in the server environment and is never sent to the browser, stored or logged |
| Untrusted sources | Source text is data, never instructions. Outbound fetches use HTTPS with the global allowlist plus admin-admitted workspace hosts, public-address pinning, size and time limits, and re-validated redirects. Editors cannot admit hosts |
| Model data | Only excerpts with "Allow AI to read", from reviewed updates, are sent; new and dismissed updates are excluded per decision. Company context is labeled user-provided. Shared reports exclude excerpts and quoted chat statements |
| Cost | Durable per-user, per-workspace and global caps on Cookin-billed AI; a kill switch |
