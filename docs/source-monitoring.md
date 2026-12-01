# Source Monitoring

Phase 4 · implemented November 27, 2026; the decision-page flow (Phase 8) on December 1, 2026. A team follows the sources it trusts; new items become updates for the decisions they match; reviewing one can lead to a saved, revised simulation that remembers why it changed. [README](../README.md#deployment-and-verification) owns dated release and acceptance evidence. Tables, actions and click-to-database flows are in [architecture](architecture.md).

## Product idea

Custom feeds alone are not a moat: ChatGPT and Claude projects, Productboard Spark, Feedly and Gemini Notebook already follow sources and summarize them. Cookin’s bet is **decision memory**: which update changed which assumption, which saved run followed, and later what actually happened.

**The loop:** source update → **Review impact** → an assumption change proposed in chat → a same-seed preview → a saved run marked **“Revised after: ⟨update⟩”**. The link is stored as `decision_signals.resulting_run_id`. Every step happens on the decision page; the Sources page is for managing sources, not a required stop.

Whether teams return because Cookin explains *why their view of a decision changed* is still a pilot hypothesis.

## Vocabulary

| Word | Meaning | Stored as |
| --- | --- | --- |
| **Source** | Something the workspace follows: a newsletter, blog, podcast, YouTube channel, Bluesky account or data feed | `watches` |
| **Update** | A new item from a source that matches a decision | `decision_signals` (status `new`) |
| **Evidence** | An update after review, or any imported file or excerpt | `evidence_versions`; signal `reviewed` or `attached` |
| **Collection / Event** | A reusable group of sources a decision can follow as a whole | `source_sets` (`collection`, `event`) |
| **Company context** | The team’s brief and standing instructions | `workspace_context` |

## What a user sees

**Sources page** (`/workspace/:id/sources`), in four tabs:

| Tab | Content |
| --- | --- |
| Updates | The inbox across decisions, grouped by stage (`updateStage()` in `src/frontend/sources/update-card.tsx`): new; not in a saved run yet (attached to the draft, **Continue review**); revised a saved run (**View revised run** opens `?run=`); dismissed (**Restore**). Each card shows what changed, why it matched (matched words, or a labeled AI note), source, date, locator and coverage. New updates offer **Review impact**, **Add as evidence** and **Dismiss** |
| Sources | Source cards and the **Add source** dialog; then collections and events |
| Files | The existing file, text, web, Linear, Notion and Slack import, plus the evidence library |
| Company context | Brief and instructions. Admins edit; editors read |

**Add source dialog.** Type tiles (Paste a link, News, Podcast, YouTube, Event, Bluesky, Data feed), the curated catalog, then one confirm step: name, optional topics, daily or weekly checks, links to decisions or collections, and **Allow AI to read updates from this source**.

**Source card.**
- A coverage label: Full text, Transcript, Show notes, Description or Headline only.
- A status:

  | Status | Meaning |
  | --- | --- |
  | Healthy | Checks succeed and items are recent |
  | Quiet | Checks succeed, but nothing was published for 14 days (daily) or 45 days (weekly) |
  | Failing | The last check failed; it retries with backoff |
  | Stale | No successful check for two cadence periods, so scheduled checks are not keeping up |
  | Paused | Not checked on schedule |
  | Waiting for first check | Never checked successfully |

- The last and next check, the newest item date and **Check now**.

The rules live in `src/shared/source-health.ts`.

**Decision page** (`src/frontend/decisions/editor/source-impact.tsx`).
- **Source updates** card under the workflow bar: up to three new updates with **Review impact** right there, updates not in a saved run yet (**Continue review**), the sources followed and their last check, and **Check now** (`check-sources`). A saved decision without sources shows **Add sources** instead.
- **+ → Add sources** (or the card): follow an existing source or collection, or add a new one. On a saved decision the follow is checked right away and the dialog shows what each source read and how many items match this decision, or why nothing matched. Before the first save the follows are staged in the browser and created by `save-preview`; check them afterwards with **Check now**.
- **Review impact** replaces the card with a guided panel: the update is attached → change the assumptions (Thinking chat, a manual edit, or the sample’s prepared suggestion) → preview with the saved run’s seed → save. If Thinking asks questions or changes nothing, the panel says what to do next, including previewing anyway. **Close** keeps the update in the draft. If the update is removed from the draft, the panel says that saving will not record it.
- The preview shows the before → after comparison (chance of hitting the target per option and the changed assumptions) and which updates saving will record.
- The **Updates** tab of the context rail (Brief · Evidence · Updates) holds **Source impact** (which update revised which run, with the change per option and **View run**), the full inbox and the source list. In the saved view the rail sits under the results.
- The saved-run view shows **Revised after** for every update whose review led to that run, and compares the run with its prior run.

## Coverage: what Cookin actually reads

| Source | How it is read | Coverage |
| --- | --- | --- |
| News feed (RSS/Atom) | The feed; `content:encoded` when it holds the article | Full text when the feed carries it; otherwise up to 3 new articles per check are read with Readability, else summaries |
| Publisher or event page | Same-site article links under `<main>` | Headlines and dates; full text for up to 3 new items when readable |
| Podcast feed | The feed (large archives are read to 1.5 MB, newest items kept) | Show notes; a publisher’s timed transcript (VTT/SRT) for up to 2 new episodes, up to 16,000 characters, timestamps as locators |
| YouTube channel or playlist | Public RSS feed `https://www.youtube.com/feeds/videos.xml?channel_id=…\|playlist_id=…`, no key | Titles and descriptions only. Captions are not read |
| Bluesky | Public AppView API | Post text |
| Data feed | An HTTPS JSON endpoint or a read-only PostgreSQL view (credentials in Settings) | The supplied text |

**Not shipped:**
- audio transcription;
- caption scraping;
- paywalled pages;
- grouping the same story across sources (“also reported by”);
- digests sent outside the app.

**Paste a link** (`src/backend/sources/source-detect.ts`):
1. A YouTube channel, handle or playlist becomes its RSS feed. A handle is resolved from the first 1.2 MB of its page.
2. RSS or Atom becomes a feed. It is a podcast when at least half its items carry audio; newsletters that publish an occasional episode stay news.
3. An HTML page that advertises `<link rel="alternate">` resolves to that feed.
4. Anything else is followed as a page.

Detection saves nothing.

## Host admission

Every fetch goes through `src/backend/infrastructure/source-network.ts`:
- HTTPS only;
- an allowed host;
- public-address pinning;
- at most 2 redirects, each re-validated;
- a 1.5 MB limit and a 7-second timeout.

**Who can add what:**

| Who | May add sources from |
| --- | --- |
| Admin | Any public host. The first source on a new host admits it for the workspace (`workspace_source_hosts`) |
| Editor | Admitted hosts, globally allowed hosts or the curated catalog |

The global list is the built-in publishers, `www.youtube.com`, the catalog hosts and `COOKIN_SOURCE_HOSTS`. IP literals and hosts without a dot are refused. Adding a locator the workspace already follows reuses that source and only adds the new links, so sources are never duplicated.

## Refresh pipeline

`src/backend/sources/source-refresh.ts`, per source:

1. **Claim** a 5-minute lease with one atomic `UPDATE … RETURNING`, and record `last_checked_at`. Concurrent workers: exactly one wins.
2. **Read** the newest items through the adapter (`src/backend/sources/adapters/`).
3. **Capture** only items whose source key (`watch id : item id`) the workspace has not stored. Enrich a few of them with full text or a transcript, within a 20-second budget.
4. **Store** each new item as evidence with `modelAllowed = watch.analysis_allowed`. Review still gates chat and forecasts exactly as before.
5. **Match** every captured item published within the last 60 days (or undated) against each decision in `effective_watch_targets`:
   - with topics, an item must mention a topic;
   - without topics, it must mention one of the decision’s own words (question, metric, option names; stopwords removed, simple stems).

   Matches insert a signal with `match_terms`, `ON CONFLICT DO NOTHING`. Already-captured items still reach decisions linked since the last check.
6. **Record health:**
   - on success: `last_success_at`, `latest_item_at`, `item_count`, `new_item_count`, `coverage`, `failure_count = 0` and the next check after 1 or 7 days;
   - on failure: `failure_count + 1`, `last_error`, and a retry after `min(2^prior failures, 24)` hours (1, 2, 4, 8, 16, then 24).

Re-running a check, or overlapping runs, creates no duplicate evidence or signals. A manual **Check now** ignores the schedule and pause, but not a held lease.

## Review and decision memory

`src/backend/sources/update-inbox.ts`:

| Action | Effect, in one transaction |
| --- | --- |
| `review-impact` | Sets the evidence’s `modelAllowed` (not in demo), marks the signal `attached` and adds the evidence to the decision’s saved draft. Refused for headline-only items. The browser then restarts the draft from the decision’s latest saved run (even when an older run is on screen) with the same seed, opens the guided panel and pre-fills a Thinking message, which the user sends. **Continue review** on an update already in the draft only reopens the panel: no second `review-impact`, so the draft keeps its edits and the update keeps its current **Allow AI to read** setting. The demo has no model chat: it shows a prepared suggestion (`sampleAssessment()`) to load into the draft. Either way the revised run is saved through `save-preview`, which records **Revised after** |
| `review-signal` (`attached`) | **Add as evidence**: attaches without changing AI permission and without opening chat |
| `dismiss-update` | Marks the signal `dismissed`. Nothing else changes. A dismissed update never reaches that decision’s chat, as an attachment or through its source |
| `restore-update` | **Restore**: a dismissed update becomes `new` again. Nothing else changes |

When `save-preview` saves a run for an existing decision, every `reviewed` or `attached` signal whose evidence the run includes and that has no `resulting_run_id` yet gets this run’s ID, and the response lists them as `revisedAfter`. Later runs never overwrite it, so an update revises at most one run; once linked, its card offers **View revised run** instead of Review impact. The saved-run view lists those updates as **Revised after**.

**The sample workspace.** Its fictional source (“Fieldwork release notes”, kind `sample`, paused) is checked once when the sample opens, so the update is waiting on the decision page; **Check now** re-reads it without duplicates. The browser keeps its sample for 24 hours. **Start a fresh sample** in the sample’s navigation deletes it and opens a clean one. The `/demo` walkthrough compares numbers in the browser only and sends people to the sample workspace for the saved revision.

## Collections, events and the catalog

- A decision can follow a collection; it then receives updates from every source in it, including sources added later.
- `effective_watch_targets` is the union of direct follows and set follows; refresh, chat and the Sources UI all use it.
- An event collection has start and end dates.

The curated catalog (`src/shared/source-catalog.ts`) was checked on November 27, 2026, through the same network guard and parsers:

| Source | Type |
| --- | --- |
| Lenny’s Newsletter | News |
| SaaStr | News |
| Product Talk | News |
| The Pragmatic Engineer | News |
| Acquired | Podcast, with VTT transcripts |
| Lenny’s Podcast on YouTube | YouTube |
| Y Combinator on YouTube | YouTube |
| AWS re:Invent 2026 bundle (December 1–5) | Event: AWS News Blog, AWS What’s New, AWS Events on YouTube |

Adding the event bundle creates an event collection of deduplicated sources.

## Company context in chat

Chat adds `companyContext` (brief and instructions) to the user message, labeled as user-provided background. The prompt (`simulate-chat-33`) says it shapes framing and terminology but is never a cited source for a number and never overrides the rules. Source text stays untrusted data.

## Optional AI triage

With `COOKIN_SOURCE_TRIAGE=1`, the job runner makes one small call for each new update from a source that allows Cookin AI. The call returns relevance, a note of at most 40 words, the affected option and a direction, shown as an **AI note**. It never edits a draft.

Each call is admitted and settled in the Phase 5 ledger:
- `purpose = 'source-triage'`, actor `cookin-jobs`;
- capped by `COOKIN_SOURCE_TRIAGE_DAILY` (default 60) and the global daily spend cap.

Off by default; no labeled evaluation has been run.

## Jobs and operations

`npm run jobs:run` (`tools/jobs/run-jobs.ts` → `src/backend/jobs/run-due-jobs.ts`) performs one pass, then exits:
1. The sweep: expired demo workspaces, expired single-use tokens, and expired evidence that no outcome cites.
2. Up to 40 due sources per pass (sample sources excluded), three at a time (one at a time when `COOKIN_LOCAL_DEV=1`, because PGlite serves a single session).
3. Optional triage.

It prints a JSON summary.

```sh
# Locally, against the dev launcher's database:
COOKIN_LOCAL_DEV=1 DATABASE_URL=postgresql://postgres@127.0.0.1:55433/postgres npm run jobs:run
```

**Where scheduled jobs run:** the Railway cron service `cookin-jobs` (same source, database and encryption variables by reference), start command `npm run jobs:run`, schedule `*/30 * * * *`. Created November 27; settings and run evidence are in the README.

**Check now** runs the same `refreshWatch()` inline in the request, bounded by the source fetch timeouts: `refresh-watch` for one source card, `check-sources` for the sources a decision follows (at most 6, least recently checked first, three at a time; one at a time under `COOKIN_LOCAL_DEV=1`). Phase 7 removed the legacy Netlify workers and their `AWL_API_KEY` / `COOKIN_JOB_ORIGIN` variables.

## Configuration

| Variable | Meaning |
| --- | --- |
| `COOKIN_SOURCE_HOSTS` | Extra globally allowed hosts (comma-separated). Workspace admission usually makes this unnecessary |
| `COOKIN_POSTGRES_HOSTS` | Allowed hosts for read-only PostgreSQL views |
| `COOKIN_SOURCE_TRIAGE`, `COOKIN_SOURCE_TRIAGE_DAILY` | Optional AI triage and its daily call cap |

## Pilot measures (after the course)

These are targets, not results, to agree with design partners:
- at least 95% successful scheduled checks over seven days;
- at least 80% of sampled updates judged relevant;
- fewer than 10% duplicate alerts;
- a PM reaches a new preview from an update within five minutes.

Recruit three teams, each with one live decision and 5–10 sources. If people read updates but never revisit decisions, narrow the use case before adding connectors.
