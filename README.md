# Cookin’ — Evidence-led Product Decisions

Cookin’ is a decision workspace for product leads at 51–1,000-person B2B SaaS companies: teams that have the data but not an analyst for every contested call.

1. A PM describes the decision and the options in chat.
2. Cookin’ builds an editable draft from company records and selected market sources.
3. A seeded simulation compares the options as likely ranges.
4. Every saved version keeps its inputs, source references, assumptions and seed.
5. Followed sources bring in updates; reviewing one can lead to a revised run that records why it changed.
6. The team can record what actually happened.

**Stage (December 1, 2026):** a working alpha at [app.usecookin.com](https://app.usecookin.com), ready for design-partner pilots. Phases 3–8 are live; the latest release is `phase8-2026-12-01-r2`. The customer segment, repeat usage and willingness to pay are still untested hypotheses.

| Phase | State |
| --- | --- |
| 3 · Conversational Simulate | Live |
| 4 · [Source monitoring](docs/source-monitoring.md) | Live; scheduled refresh every 30 minutes |
| 5 · [Managed AI](docs/managed-model-access.md) | Live; online chat-to-save acceptance passed |
| 6 · UI redesign and landing page | Live (`phase6-2026-11-28`); signed-in chat-to-save passed online |
| 7 · Cleanup | Live (`phase7-2026-11-30`); Netlify path and the legacy background estimate removed; demo **Review impact** records **Revised after**; prompt `simulate-chat-33`; Slack, Linear and Notion connect, import and share on the product domain |
| 8 · Decision flow | Live (`phase8-2026-12-01`); source updates, the guided **Review impact**, the before → after comparison and **Source impact** on the decision page; a new follow is checked at once; the sample’s update waits when it opens |

## Use the product

The [landing page](https://app.usecookin.com) has a live demo: its sliders rerun the simulation in the browser. Its **Pricing** section shows the planned pricing from the pitch deck (a 10-team beta at $99 a month, then Basic, Premium and Enterprise by simulations a month and agreement length); nothing is billed, and every workspace is free during the alpha. Sign in with Google, open or create a team workspace, and choose **New decision**. The fictional [guided demo](https://app.usecookin.com/demo) needs no sign-in and uses a guided flow, not a model. Its walkthrough only compares numbers in the browser; **Open the sample workspace** runs the full loop, with the sample’s source update already waiting on the decision page (**Start a fresh sample** resets it).

The decision page puts the chat on the left and the context rail on the right (**Brief · Evidence · Updates**; under the results once a run is saved). The workflow bar above them shows **Draft → Preview → Saved** and the one next action.

1. **Describe the decision** in ordinary language. Attach company records or sources through **+ → Attach evidence**, before or after the decision is saved. A Slack channel message can be imported with the **Import to Cookin’** message shortcut (not from DMs). Each file’s **Allow AI to read** setting decides what the model sees. A re-import starts from the source’s current setting.
2. **Choose a mode.**
   - **Instant** is for discussion and reading facts.
   - **Thinking** (also offered as **Develop forecast · Thinking**) builds supported option estimates.
   - When company data is missing, Cookin’ asks for specific records first, and uses labeled public research only if those records stay insufficient.
3. **Review assumptions** at any time. It names what still blocks a preview. Readiness is computed from the checked draft, not from the model’s wording.
4. **Preview simulation** runs in the browser and is not saved. Changing any input requires a fresh preview.
5. **Save simulation** recomputes the exact preview on the server and appends a version. Earlier runs never change.
6. **Export or share** from a saved run:
   - report grants (sending a link needs at least one);
   - report links to a Slack channel (the Cookin app must be added to it), a Linear issue comment or a Notion page;
   - an unpublished Datawrapper chart.

   Recording the team’s choice and the outcome review are optional. **Reuse in a new decision** copies a saved draft with its options.

**Follow sources.** Under **Sources**, or **+ → Add sources** in a decision (also offered by the decision’s **Source updates** card):
- Paste a link, or pick from the catalog: newsletters, podcasts, YouTube channels and conference bundles.
- On a saved decision, a new follow is checked right away and shows what matched, or why nothing did. **Check now** on the card checks the decision’s sources again.
- New items that match a decision appear in its **Source updates** card, in the **Updates** rail and under **Sources → Updates**.
- **Review impact** opens a guided path on the decision page: change the assumptions (a prepared Thinking message, or your own edit; the sample shows a prepared suggestion), preview with the saved run’s seed and a before → after comparison, then save. That run shows **Revised after: ⟨update⟩**, and **Source impact** lists which update revised which run. An update reviewed but not saved stays on the card as **Continue review**. **Dismiss** changes nothing else; **Restore** brings it back.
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
- `DEEPSEEK_API_KEY` in `.env.local` serves as the managed AI key in loopback development. `npm run smoke` needs it too: without it, the AI-status step sees the workspace’s own key and fails, so a fresh worktree needs the file as well.

> **OneDrive note.** This folder syncs through OneDrive. Mark `Cookin/` as **Always Keep on This Device**. Cloud-only placeholder files in `node_modules` make type checks and the dev server stall for many minutes.

```sh
npm run check     # TypeScript
npm test          # deterministic tests (106)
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
| Connectors | `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET`, `SLACK_SIGNING_SECRET`, `LINEAR_CLIENT_*`, `NOTION_CLIENT_*`. `.env.example` lists every runtime variable.<br>• The owner’s provider apps must list `https://app.usecookin.com/api/connect/<provider>` as a redirect: Slack app `A0CL4GPFHPT`, the Linear OAuth app “Cookin” (workspace `usecookin`), and the Notion connection “Cookin”. Each still lists the old sandbox URL too.<br>• Slack’s Interactivity request URL is `https://app.usecookin.com/api/slack`.<br>• The Slack bot (shown as “Cookin Staging”) has `chat:write` only, so it posts in a channel only after the app is added to it.<br>• Notion installs only into its development workspace, “Cookin Test” |
| Source hosts | Workspace admins admit hosts in the app. `COOKIN_SOURCE_HOSTS` and `COOKIN_POSTGRES_HOSTS` extend the global allowlists. Public-address and redirect checks always apply |
| Background work | Cron service **cookin-jobs** (ID `09e52999-e5db-452a-92ef-d076196cd62a`):<br>• same source as `cookin-app`;<br>• start command `npm run jobs:run`, schedule `*/30 * * * *`, restart policy Never;<br>• variables are references only: `DATABASE_URL=${{cookin-app.DATABASE_URL}}`, `COOKIN_ENCRYPTION_KEY=${{cookin-app.COOKIN_ENCRYPTION_KEY}}`, `RAILPACK_PRUNE_DEPS=false` |
| Source triage (optional) | `COOKIN_SOURCE_TRIAGE=1`, capped by `COOKIN_SOURCE_TRIAGE_DAILY` (default 60). Off. Triage runs in `cookin-jobs`, which has no managed-AI variables; there the managed policy defaults to `off`, so only own-key workspaces would be triaged unless those variables are referenced too |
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

`Cookin/` is a git repository (since November 27): one branch per phase, merged to `main` after acceptance. Since November 30 its remote `origin` is the public GitHub repository [jaycee-w/cookin](https://github.com/jaycee-w/cookin).
- `main` there is protected: a pull request with one approval, no force push, no deletion. The owner can bypass it.
- `main` is pushed only on the owner’s request, after checking that no private file is tracked (AGENTS.md lists them).

## Deployment and verification

**Live (checked December 1, 2026, 15:31–15:36 PST):**

| Service | Deployment | Source |
| --- | --- | --- |
| `cookin-app` | `460eb01e-80ca-4703-8bb1-51164e177750`, December 1, 15:29 PST | Release `phase8-2026-12-01-r2` (`main` at `ed1780a`), prompt `simulate-chat-33`. The `sourceSha256` `20bf7012…2fd4b5` at the product domain matches the local marker; `/` and `/demo` return 200; the landing page serves **Pricing** and a signed-in workflow passes (below) |
| `cookin-jobs` | `7f3bd5d7-5221-4bf0-af80-7e7caa3bfdca`, December 1, 15:30 PST | The same source (`main` at `ed1780a`). The last run on the previous deployment (15:30 PST) exited cleanly; the first scheduled run on this one (16:00 PST) was not yet observed when this was written |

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
- **`phase7-2026-11-28`.** Cleanup. No migration, no environment change; the engine is unchanged.
  - Removed the Netlify path: `netlify.toml`, `netlify/functions/`, the `AWL_API_KEY` / `COOKIN_JOB_ORIGIN` worker branches (neither was set in Railway) and the `NETLIFY_DB_URL` fallback. **Check now** runs inline, as it already did on Railway. `netlify/database/migrations/` keeps its name and stays authoritative.
  - Dropped `@netlify/async-workloads` and `@netlify/database` (1,624 lockfile packages; no other version changed). The production audit went from 63 advisories to 2 moderate.
  - Retired the legacy background estimate (`preview-model`, `create-run`, `run-status`, `estimateRun`, the stuck-run sweep). The demo’s **Review impact** now shows its prepared suggestion in the browser and saves through `save-preview`, so its revised run records **Revised after**.
  - The Datawrapper CSV column and chart title say “Chance of hitting target”, like the product (labels moved to `src/shared/result-labels.ts`). Report URLs are unchanged.
  - Prompt `simulate-chat-33`: a question answered “not sure” is not asked again in other words or as a request for the same data, the field stays unset, and “not sure” about whether data exists counts as declining it.
- **`phase7-2026-11-30`.** Connector fixes found on the product domain. No migration, no environment change, no prompt change; the engine is unchanged.
  - A Slack import link (`/sources?slack=…`) opens the **Files** tab.
  - The Slack shortcut imports channel messages only; in a DM or group DM it shows a notice instead of failing.
  - Re-importing a source applies that import’s **Allow AI to read** choice, even for unchanged content. The preview box starts from the source’s current setting (new read-only action `evidence-permission`).
- **`-r2`.** Phase 7 close-out. No behavior change: the only source edit is the `model-transport.ts` header comment, which no longer lists the retired background assessment. The release fingerprint covers `src/`, so it was redeployed to keep `main` and the live marker equal.
- **`phase8-2026-12-01`.** Source-driven revision on the decision page ([source monitoring](docs/source-monitoring.md#what-a-user-sees)). No migration, no environment change, no prompt change; the engine is unchanged.
  - New workspace actions `check-sources` (Check now on a decision, and the first check after a follow) and `restore-update`; `save-preview` also returns `revisedAfter`.
  - The sample’s fictional source is checked once when a sample opens; `/api/demo/session` accepts `{ "fresh": true }` for **Start a fresh sample**.
  - The decision page takes `?run=<run>` to show a saved run first.
- **`-r2`.** The landing page’s **Pricing** section: the planned pricing from the pitch deck as static copy (nothing is billed), with **Pricing** links in the site navigation and footer. The five section links now hide below 860 px instead of 760 px. No migration, no environment change, no prompt change; the engine is unchanged.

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

- **Phase 7** (November 28, fictional or approved public data):
  - **Review impact → save → Revised after**, on `phase6-2026-11-28-r2` before the deploy (18:04 PST, QA workspace “Cookin Staging QA”, which follows SaaStr). **Review impact** on the SaaStr update “5 Interesting Learnings from HubSpot…” → the prepared Thinking message → one managed Thinking turn (33 s; allowance 18 → 17), which judged that the update did not justify changing the assumptions → preview → save. The saved run shows **Revised after: 5 Interesting Learnings from HubSpot… (SaaStr)** before and after reload; the run list grew from 1 to 2. The team path is unchanged in Phase 7;
  - on `phase7-2026-11-28` (23:16–23:19 PST): the guided demo’s sample workspace → **Check now** (“Check finished.”) → **Review impact** → **Load suggestions into draft** → preview → save → reload shows **Revised after: Fieldwork adds reporting to its mid-tier plan (Fieldwork release notes)**, with Move to Enterprise at 53% → 20%;
  - signed in, in the “Phase 5 acceptance” workspace: **Continue in chat** → one Instant turn (allowance 17 → 16) → preview → save → reload. The saved values equal the preview ($224,174.89 and $207,886.45), and the run list grew from 2 to 3.
- **Connectors** (November 30, QA workspace “Cookin Staging QA”, test content only). Phase 2 had accepted them on the Railway sandbox on November 22–24.
  - **Connect.** Slack and Linear first rejected `redirect_uri=https://app.usecookin.com/api/connect/<provider>`. After the provider apps were updated (Runtime and deployment → Connectors), **Connect** → consent → “Integration connected.” passed for Slack, Linear and Notion. Each refreshed the existing connection. Linear skips its consent page for an app the user already authorized.
  - **Import.** Linear `USE-5` and Notion `Cookin-test` previewed one excerpt each. Unchanged since November 24, they returned their existing evidence rows. The Slack shortcut on a fictional `#all-cookin` message added the evidence “Slack message”.
  - **Fixes.** These checks found the three issues fixed in `phase7-2026-11-30`. Each was rechecked online at 16:50 PST:
    - the Slack link now opens **Files**, where the preview is (before, **Updates**);
    - in a DM the shortcut opens the notice “Import to Cookin’ works on channel messages only…” (before, a 400 and Slack’s “Sorry, that didn’t work.”);
    - a re-import preview of Notion `Cookin-test` starts with **Allow AI to read** ticked, its current setting.
  - **Share** (18:37–18:50 PST). The fictional “Cedar Bags” report was granted to the reserved address `pilot-recipient@example.com` and sent with **Send report link**:
    - to `#all-cookin`, after the app was added to the channel (the first send failed with “Check that Cookin’ has joined it.”);
    - to Linear `USE-5`, as a comment under the connected user’s name;
    - to the Notion page `Cookin-test`, as an appended block.

    Each link opens the shared report at `https://app.usecookin.com/reports/…`. Screenshots are in `.local/phase7-evidence/2026-11-30-*.jpg`.

- **Phase 8** (December 1, `phase8-2026-12-01`, fictional data):
  - sample, 15:15–15:17 PST: `/demo` → **Open the sample workspace** → the Fieldwork update is already on the decision page (no **Check now**) → **Review impact** → **Load suggestions into draft** → preview (Move to Enterprise 53% → 20%, the other options 0 pp) → save → reload shows **Revised after: Fieldwork adds reporting to its mid-tier plan (Fieldwork release notes)**, two saved runs and the **Source impact** entry;
  - signed in with Google, QA workspace “Cookin Staging QA” (follows the catalog source SaaStr), 15:18–15:21 PST: the decision page’s **Source updates** card listed 4 new SaaStr updates and **Source impact** showed two earlier revisions → **Check now** “SaaStr · 10 items read (3 new) · 9 updates for this decision” → **Review impact** on “What’s Hot in B2B? Adtech…” → the team panel’s guidance → preview anyway (“No assumption changed”, compared with the run of 22:08 UTC) → save → reload shows **Revised after: What’s Hot in B2B? Adtech. Yes, Adtech. (SaaStr)**, and the run list grew from 3 to 4. No model turn was used (Phase 7 had verified the Thinking step online). Then, on the fictional Cedar Bags decision, **Add sources** → follow SaaStr → the first check reported “SaaStr · 10 items read · 4 updates for this decision”: items already captured reached the newly linked decision at once.
- **Phase 8 r2** (December 1, `phase8-2026-12-01-r2`, fictional data):
  - the landing page serves the **Pricing** section; the beta and all nine plan rows match the pitch deck, and the three plan cards line up at 1,280 px with no horizontal scroll;
  - signed in with Google, in the fictional “Phase 5 acceptance” workspace: the packaging decision → preview → save → reload. The saved values equal the preview (medians $1,016,800, $1,051,482 and $1,059,409; chance of hitting target 0%, 52% and 70%).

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
- **Phase 7** (November 28):
  - `npm run check`, 100 tests and `npm run build` pass; `npm run smoke` passes against a fresh `COOKIN_LOCAL_DATABASE_DIR`. The smoke test now saves every run through `save-preview`, checks that `create-run`, `run-status` and `preview-model` are rejected, and checks that the demo’s revised run sets `decision_signals.resulting_run_id`;
  - browser: demo **Review impact** → suggestion → preview → save → **Revised after**; a signed-in Instant turn → preview → save → reload (values equal); **Export or share** and Settings show unchanged wording; no horizontal scroll at 375 px on `/`, `/demo` and the decision page. Screenshots are in `.local/phase7-evidence/`;
  - Instant after “not sure”, local managed DeepSeek, as `pm@cookin.test` mirroring the browser’s card answers and `sourceRequestShown`, classified by hand (`.local/evaluation/phase7-not-sure/summary.md`). A run counts as a re-ask when the reply or the next card asks again for the same figure or data:

    | | `simulate-chat-32` | `simulate-chat-33` |
    | --- | --- | --- |
    | Re-asked after “not sure” | 6 of 8 runs | 2 of 9 runs |
    | Set a flat trend after “not sure” | 0 of 8 | 0 of 9 |
    | Chat-benchmark question cases 9, 13, 18, 21, 26, 30–33, 35 | 8 of 10 (r2 run) | 9 of 10 (35 failed both times) |

    Cases 1 and 2 (capturing options) also pass with version 33, and case 21 (an explicit flat trend becomes 0) still passes.
- **`phase7-2026-11-30`** (local acceptance):
  - check, 102 tests and build pass; `npm run smoke` passes against a fresh `COOKIN_LOCAL_DATABASE_DIR`. The smoke test now revokes and grants **Allow AI to read** by re-importing unchanged content;
  - `slack-shortcut.test.ts` sends signed DM and channel requests to `handleSlack`;
  - browser:
    - `/sources?slack=…` opens **Files**, and `#context` still opens **Company context**;
    - a fictional pasted note imported with AI allowed, re-imported (the box starts ticked) and unticked, then previewed again (the box starts unticked) stays one library entry.
- **`-r2`** (November 30): check, 102 tests, build and smoke against a fresh `COOKIN_LOCAL_DATABASE_DIR` pass.
- **Phase 8** (December 1, branch `phase8-decision-flow`):
  - check, 106 tests and build pass; `npm run smoke` passes against a fresh `COOKIN_LOCAL_DATABASE_DIR` (`.local/phase8-smoke-db`). The smoke test now checks that a new sample has its update waiting before any **Check now**, `check-sources` (decision- and workspace-scoped; the sample source only in a demo), `restore-update`, the `revisedAfter` returned by `save-preview`, and **Start a fresh sample** (the old sample workspace is deleted);
  - browser, sample: `/demo` → **Review a market update** → **Open the sample workspace** → the Fieldwork update is on the decision page → **Review impact** → **Load suggestions into draft** → preview (Move to Enterprise 53% → 20%, the other options 0 pp with the same scenarios) → save → **Revised after**, the automatic comparison and **Source impact**. Also **Start a fresh sample** (a clean sample with its update), **Dismiss** → **Restore**, and **Review impact** → **Close** → **Continue review**;
  - browser, team (local managed DeepSeek, new workspace “Phase 8 QA” with fictional sample evidence): first save → **Add sources** → SaaStr from the catalog → first check “10 items read (10 new) · 3 updates for this decision” → **Review impact** → the prepared Thinking message → one Thinking turn (13 s; allowance 39 → 38), which judged that the article did not justify changing an assumption → preview (“No assumption changed”) → save → **Revised after** and **Source impact**. **Sources → Updates → View revised run** opens that run (`?run=`); **Check now** on the card re-reads SaaStr without duplicates; no horizontal scroll at 375 px;
  - after an independent code review: with an older run on screen (`?run=`), **Review impact** compares with the latest run; **Continue review** on an update whose **Allow AI to read** was turned off keeps it off after reload; removing the update from the draft makes the panel say saving will not record it; **Dismiss** in the card then **Restore** in the rail shows the update in both. Check, 106 tests, build and smoke (`.local/phase8-smoke2-db`) pass again.
- **r2** (December 1, branch `landing-pricing` on `main` at `6d087f1`):
  - check, 106 tests and build pass; `npm run smoke` passes against a fresh `.local/smoke-db` with the project’s `.env.local`;
  - browser: the **Pricing** figures match the deck. Plan cards line up at 1,280 px, stack below 1,000 px, and nothing overflows at 375 px. The five nav links stay on one line at 870 px and hide at 768 px. Signed in as the local demo PM: a new workspace with fictional sample evidence → the sample decision → preview → save → reload keeps the saved run;
  - an independent read-only review of `git diff main` found one real issue, plan-table headers crowded at 761–950 px, fixed before release.

**Not verified on the product domain:**
- The allowance-exhausted and suspended messages, which PGlite tests cover locally.
- Stored `cost_micro_usd` values. The figures above are computed from logged usage with the shipped tariff. Checking needs database access (private host only; `railway ssh` needs an SSH key the owner has not registered).
- Optional source triage, which is off.

**Known issues:**
- Instant can still re-ask after “not sure” (2 of 9 local runs with `simulate-chat-33`, down from 6 of 8). The browser’s word-for-word card filter is the only deterministic safeguard.
- A flat trend assumed after “not sure” was seen once online in r2 but not reproduced locally (0 of 17 runs). Version 33 forbids it explicitly; **Review assumptions** would show the value.
- `npm audit --omit=dev` reports 2 moderate advisories (`exceljs` → `uuid`), none high or critical. The only offered fix downgrades `exceljs` to 3.4.0.
- `workspaces.private_model_approved` has no control in Settings, which only writes its stored value back. It still reaches `approvedModel()` as `privateAllowed`, but no model call has read that since the background estimate was retired.
- `assess()` (`model-assessment.ts`) remains only for the offline `npm run benchmark`.

## Next

1. Watch `cookin-jobs` runs for a week before claiming reliable monitoring (pilot target: at least 95% successful scheduled checks).
2. Optional polish, to agree first: the decision page’s chat header in a very narrow pane; renaming `docs/*-plan.md`, which now hold current contracts.
