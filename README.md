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
| Phase 5, [managed model access](docs/managed-model-access.md) | Deployed November 27 as `phase5-2026-11-27`; online chat acceptance pending |
| Phase 4, [source monitoring](docs/source-monitoring.md) | Implemented and accepted locally on branch `phase4-source-tracking`; deployment pending |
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
npm test          # deterministic tests (92)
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
| Background work | `npm run jobs:run` runs the sweep and due source refreshes, then exits. On Railway this is a cron service `cookin-jobs` (same source and database variables, `*/30 * * * *`). **It is not created yet**; until then sources refresh only through **Check now** |
| Source triage (optional) | `COOKIN_SOURCE_TRIAGE=1`, capped by `COOKIN_SOURCE_TRIAGE_DAILY` (default 60). Off |
| Dependencies | `RAILPACK_PRUNE_DEPS=false`, which keeps `tsx` available for the migration runner |

**Releasing:**
1. Deploy from a clean copy: source and lockfile only. Exclude dotenv files, `.local/`, `node_modules`, `.next*` and credentials.
2. Write the release marker with `npm run release:fingerprint -- --write <release> <prompt-version>`. This updates `public/release.json`; its `sourceSha256` is a SHA-256 over the deployable source.
3. After deploying, compare the `sourceSha256` at `https://app.usecookin.com/release.json` with the local value. A build that succeeded, or a dashboard that shows success, is not proof that the release is live.
4. A rollback reuses an earlier healthy deployment. Never drop data or rotate keys to roll back.

Since November 27, `Cookin/` is a local git repository: one branch per phase, merged to `main` after acceptance. There is no remote.

## Deployment and verification

**Live release:** `phase5-2026-11-27`, prompt `simulate-chat-30`, deployed November 27, 2026. Its `sourceSha256` (`af588944…7afa`) at the product domain matched the local marker on November 27. Online chat acceptance belongs to the Phase 5 acceptance and is not recorded here yet.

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
- **Reuse in a new decision** gives options new IDs but keeps the earlier provenance, so every evidence-led assumption shows “needs review” until it is re-analyzed or edited. This predates Phase 4.

## Next

1. Complete the signed-in managed-AI chat-to-save acceptance on the product domain (Phase 5).
2. Deploy Phase 4, then create the `cookin-jobs` cron service (owner approval) and observe a scheduled refresh with the browser closed.
3. **Phase 6.** A minimal, Square-like redesign of the app and a public landing page with a live demo.
