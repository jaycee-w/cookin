# Cookin’ — Evidence-led Product Decisions

Cookin’ is a decision workspace for product leads at 51–1,000-person B2B SaaS companies: teams that have the data but not an analyst for every contested call.

1. A PM describes the decision and the options in chat.
2. Cookin’ builds an editable draft from company records and selected market sources.
3. A seeded simulation compares the options as likely ranges.
4. Every saved version keeps its inputs, source references, assumptions and seed.
5. Followed sources bring in updates; reviewing one can lead to a revised run that records why it changed.
6. The team can record what actually happened.

**Status (November 27, 2026):**

| Stage | State |
| --- | --- |
| Phase 3, conversational Simulate | Live at [app.usecookin.com](https://app.usecookin.com) |
| Phase 5, [managed model access](docs/managed-model-access.md) | Live; online chat acceptance passed November 27 |
| Phase 4, [source monitoring](docs/source-monitoring.md) | Live since November 27 (`phase4-2026-11-27`); scheduled refresh runs every 30 minutes (`cookin-jobs`) |
| Phase 6, UI redesign | Next |

The customer segment, repeat usage and willingness to pay are still pilot hypotheses.

## Use the product

Sign in with Google at [app.usecookin.com](https://app.usecookin.com), open or create a team workspace, and choose **New decision**. The fictional [demo](https://app.usecookin.com/demo) needs no sign-in and uses a guided flow, not a model.

1. **Describe the decision** in ordinary language. Attach company records or sources through **+ → Attach evidence**, before or after the decision is saved. Each file’s **Allow model analysis** setting decides what the model sees.
2. **Choose a mode.** **Instant** is for discussion and reading facts. **Develop forecast · Thinking** builds supported option estimates. When company data is missing, Cookin’ asks for specific records first, and uses labeled public research only if those records stay insufficient.
3. **Review assumptions** at any time. It names what still blocks a preview. Readiness is computed from the checked draft, not from the model’s wording.
4. **Preview simulation** runs in the browser and is not saved. Changing any input requires a fresh preview.
5. **Save simulation** recomputes the exact preview on the server and appends a version. Earlier runs never change.
6. **Export or share** from a saved run: report grants, Slack, Linear and Notion links, or an unpublished Datawrapper chart. Recording the team’s choice and the outcome review are optional.

**Follow sources.** Under **Sources**, or **+ → Add sources** in a decision:
- Paste a link, or pick from the catalog: newsletters, podcasts, YouTube channels and conference bundles.
- New items that match a decision appear under **Updates**.
- **Review impact** attaches an update and prepares a Thinking message about it. A run saved after that review shows **Revised after: ⟨update⟩**. **Dismiss** changes nothing else.
- **Company context** (brief and instructions) is included in chat as user-provided background.

Details are in [source monitoring](docs/source-monitoring.md).

**Where AI comes from.**
- With managed AI deployed, team members use AI without a key, within daily allowances; **Settings → AI** shows the remaining replies.
- Admins can switch a workspace to its own DeepSeek or Groq key under **Use your own API key (advanced)**.
- On the live Phase 3 release, a workspace admin still connects a model key.
- **Open draft** gives a manual path through review, preview and save with no AI at all.

Unfinished chats and previews live in the browser tab and are lost on reload. Saved decisions, evidence and runs persist.

## Run locally

Use Node.js 24 (`.nvmrc`) and npm, from `Cookin/`:

```sh
npm ci --cache ./.npm-cache
COOKIN_SIMULATE_CHAT=1 npm run dev:local
```

- Open [127.0.0.1:3000](http://127.0.0.1:3000) and choose **Continue as the local demo PM**. That option exists only in loopback development.
- The launcher starts PGlite on `127.0.0.1:55433`, applies migrations, seeds `pm@cookin.test`, and starts Next.js.
- Data persists in `.local/postgres`. Set `COOKIN_LOCAL_DATABASE_DIR` to use a separate database; never reset someone’s preview database during verification.
- `DEEPSEEK_API_KEY` in `.env.local` serves as the managed AI key in loopback development.

> **OneDrive note.** This folder syncs through OneDrive. Mark `Cookin/` as **Always Keep on This Device**. Cloud-only placeholder files in `node_modules` make type checks and the dev server stall for many minutes.

```sh
npm run check     # TypeScript
npm test          # deterministic tests (93)
npm run build     # production build
npm run smoke     # HTTP regression; needs the local server and its disposable database
```

Scheduled work (sweep plus due source refreshes) runs once per call:

```sh
COOKIN_LOCAL_DEV=1 DATABASE_URL=postgresql://postgres@127.0.0.1:55433/postgres npm run jobs:run
```

Live model evaluations (`npm run benchmark:chat -- deepseek`, `tools/evaluation/*`) bill a provider account. Run them only with fictional or approved public inputs; reports are written to `.local/`. Structural checks and synthetic cases do not establish forecast accuracy on real company data.

## How it is built

[docs/architecture.md](docs/architecture.md) maps every page to its backend actions, every table and field to its use, and the data flow behind each main button.

| Rule set | Document |
| --- | --- |
| Conversation | [docs/simulate-language-plan.md](docs/simulate-language-plan.md) |
| Provenance and simulation | [docs/evidence-led-forecast-plan.md](docs/evidence-led-forecast-plan.md) |
| Managed AI | [docs/managed-model-access.md](docs/managed-model-access.md) |
| Source monitoring | [docs/source-monitoring.md](docs/source-monitoring.md) |

The engine runs 1,500 seeded draws per option. A triangular low/likely/high incremental effect is zeroed in the modeled no-impact branch and ramps linearly to the horizon over a fixed additive baseline trend. Medians, middle-80% ranges and target hit rates are conditional on those inputs. They are not calibrated probabilities or proven causal effects, and outcomes do not retrain the engine.

## Runtime and deployment

The product domain serves the **cookin-app** service in Railway project `5a7ef326-74b3-4bbd-af15-799939df162f`, environment `production`. The project’s historical label is “Cookin Staging”. The service uses the project’s Railway PostgreSQL database. Cloudflare manages DNS: `app` is a DNS-only CNAME to Railway. The landing/pricing experiment in `../Cookin-landing-page` is a separate project.

| Setting | Value |
| --- | --- |
| Node, build, start | Node 24; `npm run build`; `npm run start`; port 3000 |
| Pre-deploy, health check | `npm run db:migrate`; `/demo` |
| `DATABASE_URL` | Railway private PostgreSQL URL |
| `BETTER_AUTH_URL` | `https://app.usecookin.com` exactly |
| `BETTER_AUTH_SECRET`, `COOKIN_ENCRYPTION_KEY` | Stable, independent secrets. Never rotated as part of a deployment |
| Google OAuth | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`. Authorized redirect: `https://app.usecookin.com/api/auth/callback/google` |
| Team chat | `COOKIN_SIMULATE_CHAT=1`. Optional `COOKIN_SIMULATE_CHAT_WORKSPACES` limits it to listed IDs; empty means all team workspaces |
| Managed AI | `COOKIN_MANAGED_DEEPSEEK_API_KEY`, set by the owner as a server-only variable, and `COOKIN_MANAGED_AI_POLICY=open`. Allowance variables are in [managed model access](docs/managed-model-access.md#configuration) |
| Connectors | Slack, Linear and Notion OAuth redirect to `/api/connect/:provider`; Slack interactions go to `/api/slack` |
| Source hosts | Workspace admins admit hosts in the app. `COOKIN_SOURCE_HOSTS` and `COOKIN_POSTGRES_HOSTS` extend the global allowlists. Public-address and redirect checks always apply |
| Background work | Cron service **cookin-jobs** (ID `09e52999-e5db-452a-92ef-d076196cd62a`), created November 27:<br>• same source as `cookin-app`;<br>• start command `npm run jobs:run`, schedule `*/30 * * * *`, restart policy Never;<br>• variables are references only: `DATABASE_URL=${{cookin-app.DATABASE_URL}}`, `COOKIN_ENCRYPTION_KEY=${{cookin-app.COOKIN_ENCRYPTION_KEY}}`, `RAILPACK_PRUNE_DEPS=false`.<br>Deploy it with the same `railway up` command and `--service 09e52999-e5db-452a-92ef-d076196cd62a`; check runs with `railway cron list --service cookin-jobs` |
| Source triage (optional) | `COOKIN_SOURCE_TRIAGE=1`, capped by `COOKIN_SOURCE_TRIAGE_DAILY` (default 60). Off |
| Dependencies | `RAILPACK_PRUNE_DEPS=false`, which keeps `tsx` available for the migration runner |

**Releasing:**
1. Deploy from a clean copy: source and lockfile only. Exclude dotenv files, `.local/`, `node_modules`, `.next*` and credentials.
2. Write the release marker with `npm run release:fingerprint -- --write <release> <prompt-version>`. This updates `public/release.json`; its `sourceSha256` is a SHA-256 over the deployable source.
3. After deploying, compare the `sourceSha256` at `https://app.usecookin.com/release.json` with the local value. A build that succeeded, or a dashboard that shows success, is not proof that the release is live.
4. A rollback reuses an earlier healthy deployment. Never drop data or rotate keys to roll back.

Since November 27, `Cookin/` is a local git repository: one branch per phase, merged to `main` after acceptance. There is no remote.

## Deployment and verification

**Live release:** `phase4-2026-11-27-r3`, prompt `simulate-chat-31`, deployed November 27, 2026 at 23:19 PST (Railway deployment `69e21a47-729f-49e8-aced-811fbd4d1b05`, health check passed). It is r2 plus the reuse fix below. Its `sourceSha256` `9aa39657…97b7` at the product domain matches the local marker.
- **Reuse fix.**
  - **Reuse in a new decision** now keeps option IDs, so supported values keep their basis. Before, every assumption showed “needs review”.
  - Model estimates that depended on the original question still ask for review.
  - Live check in the QA workspace, unsaved: reusing the fictional packaging decision showed no review gaps and **Preview simulation** was enabled.

**Previous release** `phase4-2026-11-27-r2`, deployed November 27 at 23:11 PST (Railway deployment `cb9d9413-7c07-43d8-b2d8-ba5c0d8cfd48`). It is the Phase 4 release plus a sign-in rate-limit fix. Its `sourceSha256` `450f7491…a424` matched the local marker.
- **Sign-in rate-limit fix.**
  - Better Auth limits sign-in to 3 requests per 10 seconds per client IP.
  - Railway's `X-Forwarded-For` carries several hops, so Better Auth resolved no IP. Every visitor shared one bucket, and sessions recorded an empty IP.
  - Auth now reads Railway's `X-Real-IP` first (`workspace-access.ts`).
  - Live check: 3 sign-in requests with a fake `X-Real-IP` passed and the 4th returned 429. A different fake value and a request with no header were still 429, so the bucket follows the caller's real address, not a client-supplied header.
  - The "could not determine a client IP" warning no longer appears in the logs.
- **`cookin-jobs`** was redeployed at 23:16 PST (deployment `2dd27829-1d69-41c7-9bfe-310b0235fc43`) from `main` at `0e766ce`. That is the r3 source except its release marker, and neither fix touches the jobs runner. Its first scheduled run, at 23:30 PST, exited cleanly in 86 ms (`due=0 failed=0`).

**Phase 4 release** (`phase4-2026-11-27`), deployed November 27:

| Check | Result |
| --- | --- |
| Railway deployment | `51681a8d-47c3-44e9-887d-ff44d5794f71`: build, pre-deploy migration (applied `20261128000200_source_tracking`), health check. A later redeploy of the same release, `4aec3e85-0386-49d1-b8df-aa1e79079851` (22:48 PST, started outside this session), also passed its health check |
| Release fingerprint | `6813022d…dc78` at the product domain matches the local marker (checked after both deployments) |
| Scheduled refresh | `cookin-jobs` ran on schedule at 23:01 PST with no browser involved: `due=1 refreshed=1 newItems=10 newUpdates=5`, 2 seconds |
| Signed-in workflow on the product domain | In the QA workspace: SaaStr added from the catalog and linked to a fictional decision. The scheduled run captured it (Healthy, full text, 10 items) and produced 5 updates, visible under Updates |
| Database protection | No export was taken before this additive migration |
| Not verified online | **Review impact → chat → save** ("Revised after") was not run on the product domain; managed AI itself passed (below). Optional triage is off |

**Phase 5 release** (`phase5-2026-11-27`): deployed November 27; its fingerprint `af588944…7afa` matched before Phase 4 replaced it.

**Managed AI, online acceptance** (November 27 PST, November 28 UTC, on the Phase 4 release):
- Release `phase4-2026-11-27`, `sourceSha256` `6813022d…dc78`, Railway deployment `4aec3e85`. The live `/release.json` matches the local tree.
- Railway variables set: `COOKIN_MANAGED_AI_POLICY=open` and `COOKIN_MANAGED_DEEPSEEK_API_KEY`. The user set the key; only variable names were checked, the value was never read.
- Test workspace: new, fictional sample evidence, no model connection. `GET ai-status` returned available, source `cookin`, reason `ready`, 40/40 remaining.
- Instant turn: `deepseek-v4-pro`, 17.1 s, 2 provider calls (1 repair), 15,473 input tokens (10,112 cached), 1,828 output tokens, about USD 0.0074 at off-peak rates.
- Thinking turn: `deepseek-flash`, 15.4 s, 1 call, 8,261 input tokens (6,400 cached), 3,367 output tokens, about USD 0.0023. Prompt `simulate-chat-31`.
- Flow: Ready to preview → preview → save → reload.
  - The saved month-6 medians equal the preview ($224,174.89 and $208,984.95).
  - The report preview returns 200 and shows the same median.
  - The allowance went from 40 to 38 and still read 38 after reload.
- Both turns were logged with billing `cookin` and a ledger ID (`model_requests` rows).
- Not verified online:
  - The `cost_micro_usd` column, because Postgres has only an internal host and no public endpoint. The costs above are computed from the logged usage with the shipped tariff.
  - The allowance-exhausted and suspended messages. These need database access; PGlite tests cover them locally.

**Phase 3 release** (`phase3-2026-11-27-r2`):

| Check | Result |
| --- | --- |
| Railway deployment | `4605f481-aec9-4d0b-b102-e0a63b09c5e0`: build, migration, health check |
| Release fingerprint | `17bd6369…865a` at the product domain matches the local artifact; rechecked November 27 |
| Database protection | A custom-format PostgreSQL export was taken before the release. No restore drill has been performed |
| Signed-in workflow on the product domain | Google sign-in and a fictional **manual** scenario: source import before save → review → preview → revision → fresh preview → save → reload → export entry and report preview |
| Real model chat online | **Not verified.** No model key was configured on the live release; Phase 5 acceptance will cover it |

- **Earlier local evidence.** The full conversational flow passed with DeepSeek on fictional records. Evidence is in `.local/phase3-*` and `.local/simulation-handoff-*`.
- **Phase 2 connectors.** Slack, Linear, Notion and Datawrapper were accepted on the Railway sandbox on November 22–24. Their callbacks on the current domain have not been rechecked since.
- **Phase 5, local acceptance** (November 27):
  - TypeScript, 77/77 tests, the production build and the HTTP smoke test (including AI status and credential mode) pass.
  - Browser run in a fresh workspace with no model connection, using a fictional decision:
    - four real managed DeepSeek turns (Instant, then Thinking with question-card answers and a clarification);
    - the allowance line went from 40 to 36;
    - each turn produced one `model_requests` row with token usage (first Instant turn: 7,665 input tokens, 653 output tokens, about USD 0.002, 5.4 s);
    - the draft reached Ready, then preview → save → reload, and the saved medians matched the preview.
  - Deployed November 27 as `phase5-2026-11-27`.
- **Phase 4, local acceptance** (November 27). Disposable database, live public feeds, fictional decisions:
  - TypeScript, 92/92 tests (15 new source-tracking tests on PGlite) and the HTTP smoke test (host admission, company context, collections, Review impact, headline-only refusal, dismissal, demo review) pass.
  - All 10 catalog sources were read through the production network guard and parsers. The Acquired podcast yielded timed transcript passages.
  - Paste a link on `blog.cloudflare.com` discovered its RSS feed and offered host admission; Check now captured 15 full-text items.
  - A source was staged on an unsaved decision and created on save. It was then reused by a second decision through a collection: still one source, and the second decision received its 5 updates.
  - `jobs:run` twice: 10 new items and 5 updates, then nothing due. A forced re-delivery found 0 new items and 0 new updates.
  - Healthy, quiet, failing (HTTP 404, retry in 1 hour) and stale sources each showed their own status.
  - Dismiss left the draft, runs and evidence hashes unchanged.
  - Review impact prepared a Thinking message. The first managed DeepSeek turn failed provenance validation; a retry proposed a wider downside citing the update. Preview → save showed **Revised after** on the new run.

**Known open issues:**
- The production dependency audit reports 63 advisories (37 high, 0 critical), mostly under the legacy Netlify async-workload tooling. A targeted cleanup is still open; passing functional checks is not a clean security audit.

## Next

1. Run one **Review impact** → chat → save with **Revised after** on the product domain.
2. Watch `cookin-jobs` runs for a week before claiming reliable monitoring (pilot target: at least 95% successful scheduled checks).
3. **Phase 6.** A minimal, Square-like redesign of the app and a public landing page with a live demo.
