# Cookin’ — Evidence-led Product Decisions

Cookin’ is a decision workspace for product leads at 51–1,000-person B2B SaaS companies: teams that have the data but not an analyst for every contested call.

1. A PM describes the decision and the options in chat.
2. Cookin’ builds an editable draft from company records and selected market sources.
3. A seeded simulation compares the options as likely ranges.
4. Every saved version keeps its inputs, source references, assumptions and seed.
5. Followed sources bring in updates; reviewing one can lead to a revised run that records why it changed.
6. The team can record what actually happened.

**Stage (November 28, 2026):** a working alpha at [app.usecookin.com](https://app.usecookin.com), ready for design-partner pilots. The customer segment, repeat usage and willingness to pay are still untested hypotheses.

| Phase | State |
| --- | --- |
| 3 · Conversational Simulate | Live |
| 4 · [Source monitoring](docs/source-monitoring.md) | Live; scheduled refresh every 30 minutes |
| 5 · [Managed AI](docs/managed-model-access.md) | Live; online chat-to-save acceptance passed |
| 6 · UI redesign and landing page | Live (`phase6-2026-11-28`); signed-in chat-to-save passed online |
| 7 · Cleanup | Netlify path and the legacy background estimate removed; demo **Review impact** records **Revised after**; prompt `simulate-chat-33` (release in **Deployment and verification**) |

## Use the product

The [landing page](https://app.usecookin.com) has a live demo: its sliders rerun the simulation in the browser. Sign in with Google, open or create a team workspace, and choose **New decision**. The fictional [guided demo](https://app.usecookin.com/demo) needs no sign-in and uses a guided flow, not a model.

The decision page puts the chat on the left and the context rail on the right (**Brief · Evidence · Updates**; under the results once a run is saved). The workflow bar above them shows **Draft → Preview → Saved** and the one next action.

1. **Describe the decision** in ordinary language. Attach company records or sources through **+ → Attach evidence**, before or after the decision is saved. Each file’s **Allow AI to read** setting decides what the model sees.
2. **Choose a mode.**
   - **Instant** is for discussion and reading facts.
   - **Thinking** (also offered as **Develop forecast · Thinking**) builds supported option estimates.
   - When company data is missing, Cookin’ asks for specific records first, and uses labeled public research only if those records stay insufficient.
3. **Review assumptions** at any time. It names what still blocks a preview. Readiness is computed from the checked draft, not from the model’s wording.
4. **Preview simulation** runs in the browser and is not saved. Changing any input requires a fresh preview.
5. **Save simulation** recomputes the exact preview on the server and appends a version. Earlier runs never change.
6. **Export or share** from a saved run:
   - report grants;
   - Slack, Linear and Notion links;
   - an unpublished Datawrapper chart.

   Recording the team’s choice and the outcome review are optional. **Reuse in a new decision** copies a saved draft with its options.

**Follow sources.** Under **Sources**, or **+ → Add sources** in a decision:
- Paste a link, or pick from the catalog: newsletters, podcasts, YouTube channels and conference bundles.
- New items that match a decision appear under **Updates**.
- **Review impact** attaches an update and prepares a Thinking message about it (the demo shows a prepared suggestion instead). A run saved after that review shows **Revised after: ⟨update⟩**. **Dismiss** changes nothing else.
- **Company context** (a brief and instructions) is included in chat as user-provided background.

**Where AI comes from.**
- Signed-in team members use Cookin-provided AI (DeepSeek) without a key, within daily allowances of 40 replies per person and 150 per workspace. The line under the composer and **Settings → AI** show what is left.
- An admin can switch a workspace to its own DeepSeek or Groq key under **Use your own API key (advanced)**.
- **Open draft** gives a manual path through review, preview and save with no AI.

Unfinished chats and previews live in the browser tab and are lost on reload. Saved decisions, evidence, sources and runs persist.

## Run locally

Use Node.js 24 (`.nvmrc`) and npm, from `Cookin/`:

```sh
npm ci --cache ./.npm-cache
COOKIN_SIMULATE_CHAT=1 npm run dev:local
```

- Open [127.0.0.1:3000](http://127.0.0.1:3000) and choose **Continue as the local demo PM**. That option exists only in loopback development.
- The launcher:
  - starts PGlite on `127.0.0.1:55433`;
  - applies migrations;
  - seeds `pm@cookin.test`;
  - starts Next.js.
- Data persists in `.local/postgres`. Set `COOKIN_LOCAL_DATABASE_DIR` to use a separate database. Never reset someone’s preview database during verification.
- `DEEPSEEK_API_KEY` in `.env.local` serves as the managed AI key in loopback development.

> **OneDrive note.** This folder syncs through OneDrive. Mark `Cookin/` as **Always Keep on This Device**. Cloud-only placeholder files in `node_modules` make type checks and the dev server stall for many minutes.

```sh
npm run check     # TypeScript
npm test          # deterministic tests (100)
npm run build     # production build
npm run smoke     # HTTP regression; needs the local server and its disposable database
COOKIN_LOCAL_DEV=1 DATABASE_URL=postgresql://postgres@127.0.0.1:55433/postgres npm run jobs:run   # one scheduled pass
```

Live model evaluations (`npm run benchmark:chat -- deepseek`, `tools/evaluation/*`) bill a provider account.
- Run them only with fictional or approved public inputs.
- Reports are written to `.local/`.
- Structural checks and synthetic cases do not establish forecast accuracy on real company data.

## How it is built

[docs/architecture.md](docs/architecture.md) covers:
- every page and its backend actions;
- every table and field, and where each is used;
- the data flow behind each main button.

| Rule set | Document |
| --- | --- |
| Conversation | [docs/simulate-language-plan.md](docs/simulate-language-plan.md) |
| Provenance and simulation | [docs/evidence-led-forecast-plan.md](docs/evidence-led-forecast-plan.md) |
| Managed AI | [docs/managed-model-access.md](docs/managed-model-access.md) |
| Source monitoring | [docs/source-monitoring.md](docs/source-monitoring.md) |
| Design language | `src/frontend/common/styles/tokens.css` and [architecture § Frontend modules](docs/architecture.md#5-frontend-modules) |

**The engine.**
- It runs 1,500 seeded draws per option.
- Each option’s incremental effect is triangular (low/likely/high), set to zero in the modeled no-impact branch, and ramps linearly to the horizon over a fixed additive baseline trend.
- Medians, likely ranges (the middle 80%) and chances of hitting the target are conditional on those inputs. They are not calibrated probabilities or proven causal effects.
- Outcomes do not retrain the engine.

## Runtime and deployment

The product domain serves the **cookin-app** service in Railway project `5a7ef326-74b3-4bbd-af15-799939df162f`, environment `production`. The project’s historical label is “Cookin Staging”. Both services use the project’s Railway PostgreSQL database, which has only a private host: `railway run` from a laptop cannot reach it (see [operations](docs/managed-model-access.md#operations)). Cloudflare manages DNS: `app` is a DNS-only CNAME to Railway. The product’s own landing page is `/`; the landing/pricing experiment in `../Cookin-landing-page` is a separate project.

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
| Connectors | `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET`, `SLACK_SIGNING_SECRET`, `LINEAR_CLIENT_*`, `NOTION_CLIENT_*`. OAuth redirects to `/api/connect/:provider`; Slack interactions go to `/api/slack`. `.env.example` lists every variable |
| Source hosts | Workspace admins admit hosts in the app. `COOKIN_SOURCE_HOSTS` and `COOKIN_POSTGRES_HOSTS` extend the global allowlists. Public-address and redirect checks always apply |
| Background work | Cron service **cookin-jobs** (ID `09e52999-e5db-452a-92ef-d076196cd62a`):<br>• same source as `cookin-app`;<br>• start command `npm run jobs:run`, schedule `*/30 * * * *`, restart policy Never;<br>• variables are references only: `DATABASE_URL=${{cookin-app.DATABASE_URL}}`, `COOKIN_ENCRYPTION_KEY=${{cookin-app.COOKIN_ENCRYPTION_KEY}}`, `RAILPACK_PRUNE_DEPS=false` |
| Source triage (optional) | `COOKIN_SOURCE_TRIAGE=1`, capped by `COOKIN_SOURCE_TRIAGE_DAILY` (default 60). Off |
| Dependencies | `RAILPACK_PRUNE_DEPS=false`, which keeps `tsx` available for migrations, jobs and operator scripts |

**Releasing:**
1. Start from a clean `main` that passes check, tests, build and smoke.
2. Write the release marker with `npm run release:fingerprint -- --write <release> <prompt-version>` and commit it. This updates `public/release.json`; its `sourceSha256` is a SHA-256 over the deployable source.
3. From `Cookin/`, deploy **both** services:

   ```sh
   .local/railway-cli/bin/railway up --service cookin-app --ci
   .local/railway-cli/bin/railway up --service 09e52999-e5db-452a-92ef-d076196cd62a --ci
   ```

   The CLI uploads only files that git does not ignore. Dotenv files, `.local/`, `node_modules` and build output stay local.
4. After deploying, check four things:
   - the `sourceSha256` at `https://app.usecookin.com/release.json` matches the local value;
   - `/demo` passes the health check;
   - a signed-in flow works;
   - `railway cron list --service cookin-jobs` shows runs on the new deployment.

   A build that succeeded, or a dashboard that shows success, is not proof that the release is live.
5. A rollback reuses an earlier healthy deployment. Never drop data or rotate keys to roll back.

`Cookin/` is a local git repository (since November 27): one branch per phase, merged to `main` after acceptance. There is no remote.

## Deployment and verification

**Live (checked November 28, 2026, 17:30 PST):**

| Service | Deployment | Source |
| --- | --- | --- |
| `cookin-app` | `a2a4696b-c94a-4c4e-b188-b3af84b66d69`, 17:22 PST | Release `phase6-2026-11-28-r2` (`main` at `d516adc`), prompt `simulate-chat-32`. The `sourceSha256` `467bcff3…e43b` at the product domain matches the local marker; `/` and `/demo` return 200 |
| `cookin-jobs` | `9164c71b-25a6-44b7-86fb-8488a7b298ea`, 17:25 PST | The same source (`main` at `d516adc`). Its 17:30 PST run exited cleanly (`due=0 failed=0`) |

**Releases.** Each is a superset of the one before.
- **`phase3-2026-11-27-r2`.** A PostgreSQL export was taken before it. No restore drill has been performed.
- **`phase5-2026-11-27`.** Managed AI.
- **`phase4-2026-11-27`.** Source monitoring. Its additive migration `20261128000200_source_tracking` ran without a prior export.
- **`-r2`.** Sign-in rate limits now count each client IP:
  - Better Auth allows 3 sign-in requests per 10 seconds per IP.
  - Railway’s multi-hop `X-Forwarded-For` had left every visitor in one shared bucket.
  - `workspace-access.ts` now reads Railway’s `X-Real-IP` first.
- **`-r3`.** **Reuse in a new decision** keeps option IDs, so supported values keep their basis.
- **`phase6-2026-11-28`.** The redesign (design tokens in `tokens.css`) and the landing page at `/`. No migration, no prompt change; the engine output is byte-identical (only `drawEffects()` was extracted for the landing hero).
- **`-r2`.** Chat no longer asks an answered question again. In a live trial, answering a two-field clarification card brought the same question back:
  - several clarification answers now travel with their questions, not as bare values;
  - model history always keeps the questions a card showed;
  - prompt `simulate-chat-32` treats an answered question (including “not sure”) as settled, and Instant points to **Develop forecast · Thinking** instead of postponing estimates;
  - a new card drops any field that repeats an answered question word for word;
  - the repair hint for a user-stated figure mislabeled as reported now names the right kind, so those turns recover instead of failing the draft checks.

  No migration; the engine is unchanged.

**Accepted on the product domain** (fictional data only):
- **Phase 3.** Google sign-in and a manual scenario:
  - source import before save → review → preview → revision → save;
  - reload → export entry and report preview.
- **Phase 4.** SaaStr was added from the catalog and linked to a decision. The scheduled 23:01 PST run, with no browser open, captured 10 full-text items (status Healthy) and produced 5 updates under **Updates**.
- **Phase 5.** A new workspace with no model connection, on Cookin-provided AI:
  - an Instant turn (`deepseek-v4-pro`, 17 s, about USD 0.007);
  - a Thinking turn (`deepseek-flash`, 15 s, about USD 0.002);
  - then Ready → preview → save → reload. The saved medians equal the preview ($224,174.89 and $208,984.95), and the report preview shows the same values;
  - the allowance went from 40 to 38 and stayed there after reload;
  - both turns were logged with billing `cookin` and a ledger ID.
- **r2.** Three sign-in requests with a fake `X-Real-IP` passed and the fourth returned 429. A different fake value and a request with no header were still refused, so the bucket follows the caller’s real address. The “could not determine a client IP” warning is gone.
- **r3.** Reusing a fictional packaging decision showed no review gaps, and **Preview simulation** was enabled.
- **Phase 6** (November 28, signed in with Google, in the fictional “Phase 5 acceptance” workspace):
  - the landing page renders its hero canvas and live demo; the guided demo loads;
  - on a saved decision, **Continue in chat** → a Thinking turn → **Develop forecast · Thinking** from the next-step card → Ready → preview → save → reload. The saved values equal the preview ($224,174.89 and $207,886.45), the run list grew from 1 to 2, and the comparison shows 5% → 1% for the add-on option;
  - both turns used `deepseek-flash` with billing `cookin` and a ledger ID; the allowance line went from 38 to 36;
  - **Export or share** opened on the reloaded saved run;
  - `/` and `/demo` have no horizontal scroll at 375 px.
- **Phase 6 r2** (November 28, 17:27 PST, a fictional “Fennel” Brazil decision in the same “Phase 5 acceptance” workspace):
  - Instant asked for the target, the status-quo trend and Brazil history in one card; the answers were 50,000, “Not sure” and “Not sure”;
  - the answers arrived with their questions. The reply recorded the target, asked nothing again and pointed to **Develop forecast · Thinking**;
  - the allowance line went from 32 to 30.

**Accepted locally** (disposable databases, fictional inputs):
- **Phase 4.** Tests and the HTTP smoke test pass, covering:
  - host admission, company context and collections;
  - Review impact, the headline-only refusal and dismissal.

  In the browser:
  - all 10 catalog sources were read through the production network guard;
  - feed discovery from a pasted link worked;
  - a source staged before the first save was created on save, then reused by a second decision through a collection;
  - repeated `jobs:run` was idempotent;
  - healthy, quiet, failing and stale sources each showed their own status;
  - **Dismiss** changed nothing else;
  - **Review impact** → Thinking → save showed **Revised after**.
- **Phase 5.** Four managed DeepSeek turns, one `model_requests` row each, and preview/save parity.
- **Phase 6** (November 28):
  - `npm run check`, 95 tests and `npm run build` pass; `npm run smoke` passes against a fresh `COOKIN_LOCAL_DATABASE_DIR`;
  - engine parity: `simulate()` output is identical to `main` before the change for 16 seed/risk combinations, and a test ties the landing hero’s draws to the engine’s medians;
  - browser regression on desktop and at 375 px: chat → Thinking (one managed turn, 27.7 s, allowance 40 → 39) → Ready → preview → save → reload (saved values equal the preview) → export; Sources (**Check now**, Updates); demo **Review impact** → suggested assumptions → revised run (53% → 20%); Settings; landing (live demo sliders recompute, 53% → 81%); guided demo; no horizontal scroll at 375 px. Screenshots are in `.local/phase6-evidence/`.
- **Phase 6 r2** (November 28, local managed DeepSeek, fictional Brazil expansion):
  - the reported turn (a Hong Kong clarification answered with 500 and 4,000,000) was replayed 7 times: no repeated question, no failed turn. Before the fix, 2 of 4 replays failed the draft checks;
  - every repair of a user figure mislabeled as reported succeeded on its second attempt (5 of 5);
  - the 10 chat-benchmark cases about questions and clarifications passed 8 of 10 both before and after. Case 30 now passes. Case 9 misses only a wording regex: its target is still the correct 24%. Case 35 failed both times;
  - in the browser, card answers arrive labeled, “Not sure” is respected and the card is not repeated;
  - check, 98 tests and build pass.
- **Phase 2 connectors.** Slack, Linear, Notion and Datawrapper were accepted on the Railway sandbox on November 22–24.

**Not verified on the product domain:**
- **Review impact** → chat → save showing **Revised after**.
- The allowance-exhausted and suspended messages, which PGlite tests cover locally.
- Stored `cost_micro_usd` values. The figures above are computed from logged usage with the shipped tariff.
- Connector callbacks since the domain change.
- Optional source triage, which is off.

**Known issues:**
- Instant still occasionally re-asks a reworded version of a question the user declined; the word-for-word safeguard does not catch rewording.
- After “not sure” for the status-quo trend, Instant sometimes assumes a flat trend instead of leaving it unset (seen once online in r2). It says so in the reply, and **Review assumptions** shows the value to change.
- The demo’s **Review impact** saves through the legacy run path, which never records **Revised after** (only `save-preview` does). Unchanged in Phase 6.
- Exports keep their earlier wording: the CSV column and the Datawrapper chart title still say “target hit rate”.
- The production install reports 63 npm advisories (37 high, 22 moderate, 4 low, none critical), mostly under the legacy Netlify tooling. Passing functional checks is not a clean security audit.
- The Netlify path (`netlify.toml`, `netlify/functions/`, `AWL_API_KEY`, `COOKIN_JOB_ORIGIN`) is unused on Railway. The migrations under `netlify/database/migrations/` are still authoritative.

## Next

1. Run one **Review impact** → chat → save with **Revised after** on the product domain.
2. Watch `cookin-jobs` runs for a week before claiming reliable monitoring (pilot target: at least 95% successful scheduled checks).
3. **Phase 7 candidates**, to agree first:
   - remove the legacy Netlify path and clean up dependencies;
   - retire the legacy background estimate;
   - mobile polish.
