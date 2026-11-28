# Cookin’ — Evidence-led Product Decisions

Cookin’ helps product teams compare alternatives using company actuals and selected market evidence. A conversation builds an editable draft; the simulator produces conditional scenarios; each saved version retains its inputs, source references, assumptions and seed. Teams can return to the decision and record what happened.

**Current stage:** Phase 3 conversational Simulate. The immediate proposed delivery is [managed model access](docs/managed-model-access-plan.md), enabling approved users to sign in and use AI without personal API keys. [Decision-linked source monitoring](docs/simulate-chat-plan.md) follows that acceptance gate. English is the product/documentation language. Customer segment, repeat usage and willingness to pay remain pilot hypotheses.

## Use the product

The product URL is [app.usecookin.com](https://app.usecookin.com). Sign in with Google, open a team workspace and select **New decision**. In **Settings**, the workspace admin selects the model and connects its API account. Anonymous sample workspaces use fictional data and guided entry; they do not expose a public model account. See the verification section for the scope of current online acceptance.

1. Describe the decision and alternatives in ordinary language. Add company records or sources through **+ → Attach evidence**. A source can be added before a decision is saved. Partial form answers, a note and selected allowed excerpts are submitted together.
2. Use **Instant** for discussion, reading facts and corrections. **Develop forecast · Thinking** or **Analyze sources · Thinking** develops supported option estimates. If company data is missing, Cookin’ requests specific records; public research follows if the user cannot supply them or the records remain insufficient.
3. **Review assumptions** opens even when the draft is incomplete and names what blocks preview. Actual readiness is computed from checked inputs and source support, independently of the model’s wording. Once ready, the reply offers **Preview simulation** and extra question cards are suppressed.
4. Preview the unsaved simulation. Keep chatting or edit the draft to revise it. Changed inputs require a fresh preview. The review dialog keeps its Preview button visible below long explanations.
5. Choose **Save simulation** when satisfied. The server recomputes the exact preview using its input, seed and engine version. Revisions append to the same decision; earlier runs stay unchanged. Saving is separate from recording the team’s eventual choice.
6. **Export or share** opens from the saved state. Datawrapper requires a connected token and admin export approval and creates an unpublished chart. Team choice and outcome review are optional sections.

The workflow bar distinguishes preparation, analysis, missing information, ready preview, unsaved preview and saved/export states. Thinking shows actual processing stages, source titles and elapsed time, with Stop and Retry. Switching an active Thinking response to Instant cancels and restarts the same submitted inputs; it does not change effort midway through one provider request.

Unfinished chats and previews live in the current browser page and are lost on reload. Saved decisions, evidence and runs persist in PostgreSQL. A full cross-device conversation history is not implemented.

To review the simulator without uploading a model key, use **Open draft** to enter manual scenario inputs, then **Review assumptions → Preview simulation → Save simulation**. Evidence can stay reference-only. This exercises the simulator and saved-run/export flow; it does not provide or validate natural-language model analysis. Hosted chat currently requires a configured workspace model account.

## Run locally

Use Node.js 24 and npm from `Cookin/`:

```sh
npm ci --cache ./.npm-cache
npm run dev:local
```

Open [localhost](http://127.0.0.1:3000). **Continue as the local demo PM** is available only in loopback development. The launcher supplies local auth/encryption defaults, binds the web app to `127.0.0.1:3000` and PGlite to `127.0.0.1:55433`, and persists data in `.local/postgres`. `COOKIN_LOCAL_DATABASE_DIR` selects a separate database directory; do not reset an existing preview database during verification.

The retained development preview currently runs from `.local/simulate-verify.xzJ6lB/` with `.local/conversation-pilot-db`; canonical code remains in `src/`. To restart that specific preview, run from its directory:

```sh
NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost COOKIN_SIMULATE_CHAT=1 COOKIN_LOCAL_DATABASE_DIR=.local/conversation-pilot-db node --env-file=../../.env.local --import tsx tools/local/start-local.ts
```

`npm run dev` starts Next.js alone. A hosted or independently started server needs PostgreSQL and stable auth/encryption configuration. `npm run db:migrate` applies the ordered SQL files. `npm ci` also prepares the browser PDF/OCR assets in `public/vendor/`.

```sh
npm run check
npm test
npm run build
# Run against the local server and disposable database only:
npm run smoke
```

The deterministic tests cover conversation patches, mode boundaries, sources, provenance, readiness, simulation and migrations. HTTP smoke covers permissions, exact preview saves, saved versions, watch linkage, idempotency, sample isolation and report revocation. Live evaluations are separate, bill provider accounts, and use fictional/approved public inputs:

```sh
npm run benchmark:chat -- deepseek
node --import tsx tools/evaluation/evidence-forecast-check.ts
node --import tsx tools/evaluation/chat-speed-check.ts deepseek
```

Reports are stored under `.local/`. Structural validation and passing synthetic cases do not establish forecast accuracy on real company data.

## Architecture and data

| Area | Source of truth |
| --- | --- |
| Routes and initial page data | `src/app/`; stable `/workspace/:id`, `/reports/:run`, `/demo`, `/api/workspaces/:id` and `/api/workspaces/:id/chat` URLs |
| Conversation, draft, review and charts | `src/frontend/decisions/`; [conversation contract](docs/simulate-language-plan.md) |
| Authorization, forecasts and persistence | `src/backend/workspaces/`, `src/backend/decisions/`; [evidence contract](docs/evidence-led-forecast-plan.md) |
| Imports, feeds and connectors | `src/frontend/evidence/`, `src/backend/evidence/`, `src/backend/integrations/` |
| Schemas and deterministic simulation | `src/shared/decision-schema.ts`, `forecast-provenance.ts`, `simulation-flow.ts`, `simulation.ts` |
| PostgreSQL schema and migration history | `netlify/database/migrations/`; retained on Railway as well as the legacy host |
| Setup and acceptance | `tools/local/`, `tools/checks/`, `tools/evaluation/` |

Better Auth verifies team identity. Every workspace action checks origin and membership; admin-only actions also check role. Reports have separate per-run grants and recheck access on load. Credentials are encrypted with an environment-stable key. Keep independent environments’ secrets and OAuth redirect entries scoped correctly.

PostgreSQL owns identities/memberships, encrypted connections, pending approvals, watches/targets, versioned evidence, signals, decisions, runs, team choices, outcomes, report grants, deliveries and chart presets. Numeric provenance is part of existing JSON snapshots; no separate JSON database is used. Source excerpts and quoted chat statements stay out of shared reports.

The engine uses 1,500 seeded draws per option. A triangular low/likely/high incremental effect is zeroed in the modeled no-additional-impact branch, then ramps linearly to the horizon. The no-change baseline is a fixed additive trend. Displayed medians, middle 80% ranges and hit rates are conditional on those inputs, not calibrated probabilities or proven causal effects. Outcomes do not automatically retrain the engine.

## Runtime and deployment

The product domain now serves the **cookin-app** service in Railway project `5a7ef326-74b3-4bbd-af15-799939df162f`, environment `production` (the project’s historical label is “Cookin Staging”). The existing `cookin-web` service remains available as the prior Phase 2 host. The new service reuses the existing Railway PostgreSQL database and stable encryption/auth configuration. The old Netlify database is retained but its provider endpoint is disabled; its contents have not been exported or verified during this cutover. This is not a verified migration of all Netlify data.

| Setting | Required behavior |
| --- | --- |
| Node / build / start | Node 24; `npm run build`; `npm run start`; port 3000 |
| Pre-deploy / health check | `npm run db:migrate`; `/demo`; failure prevents a successful release |
| `DATABASE_URL` | The environment’s PostgreSQL URL; production uses Railway’s private network |
| `BETTER_AUTH_URL` | Exact canonical HTTPS origin, `https://app.usecookin.com` |
| `BETTER_AUTH_SECRET`, `COOKIN_ENCRYPTION_KEY` | Stable independent secrets; never rotate as part of an ordinary deployment |
| Google OAuth | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`; register the exact callback `https://app.usecookin.com/api/auth/callback/google` in that Google Cloud client's Authorized redirect URIs as well as configuring the application origin |
| Team chat | `COOKIN_SIMULATE_CHAT=1`; optional `COOKIN_SIMULATE_CHAT_WORKSPACES` limits IDs, empty enables all team workspaces |
| Model credentials | Connect in workspace Settings. `.env.local` provider keys are loopback/evaluation fallbacks, not an automatic shared production account |
| Other connectors | Slack, Linear and Notion OAuth redirects use `/api/connect/:provider`; Slack interactions use `/api/slack`. Register the canonical domain with each provider before accepting its production flow |
| Source hosts | `COOKIN_SOURCE_HOSTS` and `COOKIN_POSTGRES_HOSTS` extend operator allowlists; public-address and redirect checks still apply |
| Background work | Existing Netlify entry points require a compatible dispatcher/scheduler. Chat is synchronous streaming and independent. Railway recurring jobs are not yet accepted; Phase 4 must provision and test them |

Cloudflare manages DNS. The product `app` CNAME points to Railway’s assigned target, with DNS-only routing during the cutover. The landing/pricing project is separate and is not moved by this release. `public/release.json` records the code fingerprint; compare its `sourceSha256` at the product domain with the release artifact, not just a hosting dashboard’s success state.

Railway build/start/migration settings are stored on the service, rather than introducing a deprecated `railway.json`. Release from a clean copy containing source and lockfile, excluding dotenv files, local databases, credentials, `node_modules`, `.next*` and `.local/`. Keep dev dependencies available for the `tsx` migration runner (`RAILPACK_PRUNE_DEPS=false`). A rollback can reuse a prior healthy deployment; do not drop data or rotate keys to roll back a UI release.

## Deployment and verification

Release `phase3-2026-11-27-r2`, prompt `simulate-chat-30`, was deployed on November 27, 2026. Railway deployment `4605f481-aec9-4d0b-b102-e0a63b09c5e0` reports **SUCCESS**. The product-domain [release marker](https://app.usecookin.com/release.json) returns HTTP 200 and matches the local artifact: `17bd6369e8c6e634110d234451be6f772e624fc76b78cbde3604ba6c7f78865a`. The follow-up only normalizes an empty metric label in risk explanations; the simulation engine is unchanged. TypeScript, all 69 existing tests and the production build passed again for this patch.

| Check | Recorded result |
| --- | --- |
| Clean local release | Node 24.17.0, lockfile install, TypeScript, **69/69 tests**, production build and local HTTP regression passed |
| Hosted startup | Railway production build, pre-deploy migration command and `/demo` health check passed |
| Product domain | CNAME and ownership TXT verified; Railway certificate valid; HTTPS release fingerprint matches |
| Database protection | Before deployment, the existing Railway database was exported as a PostgreSQL custom archive; header and 124 table-of-contents entries checked. The task-only SSH public key was revoked and its removal verified. No full restore drill was performed |
| Signed-in product-domain workflow | Google sign-in and a fictional **manual** scenario passed: source import before decision save → review → preview → target revision → fresh preview → save → reload → export entry and report preview. Real model chat/generation remain unverified online; the user chose not to upload a model key |

Deployment availability is not full product acceptance. After the Browser connection failed, the user explicitly approved computer-use in Chrome for online acceptance. The QA workspace stayed on **Manual assumptions**; no model key was uploaded, and the fictional evidence stayed reference-only. Real model behavior is not covered by that manual pass. Retained local evidence and machine-readable status are under `.local/phase3-*`; secrets, backups and historical acceptance artifacts remain ignored and are not included in releases.

The saved [fictional Cedar Bags QA decision](https://app.usecookin.com/workspace/172b11ac-5519-42bc-98ff-39351131ec37/decisions/3cabf7d2-0c7d-4e1c-98a6-ed3c7a1499b0) has a USD 50 baseline, a target revised from USD 42 to USD 40 and a three-month horizon. Editing invalidated the old preview. The fresh preview and reloaded saved display matched: in-house median USD 50; outsourcing median USD 41, middle-80% range USD 39–44. The export entry showed 0% and 30.2% target-hit aggregates, an unchecked send confirmation and a disabled chart-creation button. No external delivery was performed. The report preview opened for the owner; an unauthenticated request redirected to sign-in. A small follow-up copy fix gives blank metrics a readable fallback in the risk explanation.

The preceding local browser acceptance used fictional Cedar Bags records with DeepSeek: attach evidence → fact intake → develop supported estimates → partial/complete review → preview → chat revision → fresh preview → save → reload → export setup. The saved display matched its final preview. A missing-assumption/source-staleness recovery also passed. These checks do not represent the full dialogue suite or real private-data acceptance. Reports are `.local/simulation-handoff-*`; this release uses `.local/phase3-*`.

Phase 2’s November 22–24 Railway sandbox acceptance covered Google sign-in, editor removal, report-only access, Slack shortcut/import and sharing, Linear comments, Notion read/append and one unpublished Datawrapper draft. Those results are historical; changed-domain callbacks need their own release checks. No Phase 3 external message or chart delivery is implied.

The production dependency audit reports 63 advisories (4 low, 22 moderate, 37 high, 0 critical), including a large transitive graph under the legacy Netlify async-workload tooling. The dependency tree was retained for this release to avoid an unverified breaking upgrade. A targeted dependency/dispatcher cleanup remains open; passing functional checks is not a clean security audit. Historical `.local/` snapshots, databases and backups are cleanup candidates, not automatically disposable files.

## Next development target

[Managed model access and credential hosting](docs/managed-model-access-plan.md) is the proposed Phase 3.1 prerequisite: a Cookin-owned model account, isolated credential broker, durable usage controls and real production AI acceptance. This is a development plan; the hosted release still uses workspace model connections as described above. No managed account or credential has been provisioned by writing the plan.

[Decision-linked source monitoring](docs/simulate-chat-plan.md) proposes reusable company source sets, reliable scheduled retrieval, coverage-aware evidence, and review of signals against specific forecast assumptions. Custom feeds and scheduled summaries alone are already competitive features. The proposed differentiator is the accumulated link from a signal to an assumption change, comparable simulation version, team choice and observed outcome; this remains a hypothesis to test with repeated use.
