# Phase 4 Proposal — Company Context and Decision-linked Source Monitoring

November 27, 2026 · Proposed next development target; not shipped by Phase 3. [README](../README.md) owns the current product/release status. Existing conversation and evidence contracts remain in [conversation architecture](simulate-language-plan.md) and [forecast traceability](evidence-led-forecast-plan.md).

Delivery prerequisite: complete [Phase 3.1 managed model access](managed-model-access-plan.md) and its real production AI acceptance before expanding scheduled source monitoring. That plan does not provision this phase's background dispatcher or scheduler.

## Product goal

Help a product team notice when evidence from the sources it trusts changes the assumptions behind a specific decision. The desired loop is **company context → monitored source → dated evidence → affected assumption → reviewed simulation revision → chosen action → observed outcome**.

Positioning hypothesis: “Cookin’ watches the evidence behind your product decisions and shows when the assumptions deserve another look.” This extends the current conversation rather than becoming a separate general-purpose news reader.

The first pilot should focus on one repeatable decision category, such as an enterprise AI feature launch or packaging/pricing change. A company chooses its competitors, relevant releases, a few expert channels and one metric. Broad company sizes/markets and willingness to pay are unvalidated; recruit design partners with a real upcoming decision before expanding coverage.

## Competition and the moat hypothesis

The following comparison was checked against official product documentation on November 27, 2026. Features vary by plan and rollout; this is not an exhaustive market map.

| Product | Existing overlap | Implication for Cookin’ |
| --- | --- | --- |
| ChatGPT | Projects hold files/instructions/conversations; team tasks can run recurring connected work in the cloud. [Projects](https://help.openai.com/en/articles/10169521-projects-in-chatgpt), [team tasks](https://help.openai.com/en/articles/20001540-creating-and-managing-team-tasks-in-chatgpt) | Company context and a scheduled briefing are baseline capabilities, not a unique claim. |
| Claude | Projects share context; scheduled Cowork tasks can use connected tools/files and research. [Projects](https://support.claude.com/en/articles/9517075-what-are-projects), [recurring tasks](https://support.claude.com/en/articles/13854387-schedule-recurring-tasks-in-claude-cowork) | Match familiar chat, context and source selection; differentiate on the decision record and review loop. |
| Productboard Spark | Connected product context and recurring competitive scans/feedback or strategy workflows. [Spark](https://support.productboard.com/hc/en-us/articles/44571897288723-Productboard-Spark), [automations](https://support.productboard.com/hc/en-us/articles/51602415708563-Schedule-automations-with-Spark) | This is a close workflow competitor. “AI for PMs” or “weekly market research” alone is insufficient positioning. |
| Feedly Market Intelligence | Custom/source feeds, topic filtering and AI analysis over selected articles. [Following sources](https://docs.feedly.com/article/768-follow-sources-in-feedly), [AI Actions](https://docs.feedly.com/article/741-guide-to-ai-actions-for-feedly-market-intelligence) | Competing primarily on feed breadth or aggregation would be expensive and weakly differentiated. |
| Gemini Notebook (formerly NotebookLM) | Source-grounded analysis across documents, web pages, public YouTube URLs and audio, with source selection. [Supported sources](https://support.google.com/gemininotebook/answer/16215270) | Multiformat ingestion and citations are already available elsewhere. Connect evidence to a revisitable product decision. |

**Assessment:** customized sources and recurring tracking are feasible and useful, but alone are a feature advantage that larger products can reproduce. A potential durable advantage is company-specific decision memory: which evidence changed which assumption, who accepted it, what action followed and what actually happened. Trustworthy execution, accumulated relevant records and integration into the team’s recurring review can create switching costs. None is a proven moat today, and users must retain export and access controls.

Test the stronger hypothesis: a team returns because Cookin’ explains *why its view of this decision changed*, rather than because it summarizes more sources. Forecast calibration is a longer-term research target; a short pilot cannot demonstrate the accuracy of six-month forecasts.

## Reuse the current foundations

Phase 3 already has company evidence uploads, an in-chat picker, per-file analysis permission, pending source follows before save, `watches` and `watch_targets`, versioned excerpts, content hashes, leases, signal review, numeric provenance, comparable saved runs, team choices and outcomes.

Adapters already cover permitted publisher pages, RSS/Atom, YouTube discovery and selected connected sources. Their existence is not hosted acceptance. The current matching is limited, source admission depends on operator allowlists, and Railway recurring workers/scheduling still need implementation and operational verification. Reusable source sets, company instructions, semantic assumption matching and recurring digests are proposed additions.

## User experience

1. In the existing **Sources** area, create a **Company context** with a short company/product brief, preferred instructions, relevant files and reusable source sets. Context can be scoped to a project or decision. Instructions are editable user instructions; imported source text is untrusted evidence.
2. In chat, **+ → Add sources** accepts pasted URLs or selects from the library. Detect the source type, show its title and available coverage, then confirm topics, daily/weekly cadence and decision links in one compact setup. Do not require a saved decision before selection.
3. The existing Decision context panel shows selected files/source sets. Source cards show **Full text / Transcript / Show notes / Metadata only**, publication date, last checked, next refresh and any access failure. Selecting a card opens the actual captured excerpt and locator.
4. Deliver one **Updates for this decision** inbox/digest, with duplicate reporting grouped. Each item answers “What changed?”, “Why does it matter to this metric/option?”, and “Which assumption might need review?” Use a genuine data gap when the source is suggestive but cannot quantify an effect.
5. **Review impact** opens the excerpt beside the current supported assumption. Cookin’ can develop a proposed revision with its basis; the team can accept, edit, dismiss or request more data. Show a same-seed before/after preview only after the revised draft passes existing checks.
6. **Save simulation** creates a new version. It never silently rewrites an earlier forecast or the team’s choice. Outcomes remain separately recorded when observations arrive. Notifications initially stay in the product; external delivery needs the existing explicit share action until a team opts into a digest destination.

Keep the current chat/review/preview/save interaction. Sources should be searchable and reusable, with progressive detail, rather than another long configuration form in every conversation. Do not add compulsory fields for users to predict option effects or an automatic first-message consent modal.

## Coverage and feasibility

| Source type | First supported experience | Explicit boundary |
| --- | --- | --- |
| Company/product news | RSS/Atom, company release feeds and approved official article pages; retain original URL/date and excerpt | No universal paywall or arbitrary website crawler. Login/blocked/empty content is visible, not reported as “no updates.” |
| YouTube | Follow an authorized public channel/playlist for discovery; attach available permitted transcripts/captions or user-supplied VTT/SRT with timestamps | An API key does not grant access to every caption track. The official captions-download API requires video edit permission. [YouTube documentation](https://developers.google.com/youtube/data/reference/rest/v3/captions/download) |
| Podcasts | RSS episodes, publisher show notes and permitted transcript links; episode + chapter/speaker/time locators | Show notes are not the full audio. Raw-audio transcription is a later opt-in capability with explicit rights, processing cost and data handling. |
| Conferences | An event context grouping official agenda, sessions, recaps, speaker playlist and authorized notes/transcripts | One-off event context differs from a recurring publisher subscription; do not claim live conference understanding from a title/agenda. |

Start with reliable news/release RSS and one podcast feed. Add a curated YouTube playlist and one conference bundle after the first retrieval pipeline is accepted. This still exercises diverse context without promising automatic transcripts for every source.

## Technical development sequence

### 1. Operational foundation

Ship and test a Railway-compatible durable dispatcher and scheduler before marketing recurring monitoring. Reuse PostgreSQL leases/status/deduplication and existing processing logic; do not use a browser timer or a web process’s memory as the durable scheduler. Handle at-least-once delivery, backoff, concurrent jobs, rate limits, transient network errors and restarts. Separate last successful retrieval from the newest publication date and from last model analysis.

Keep same-environment credentials, source-host checks, pinned public-address/redirect validation and bounded responses. Company source onboarding needs a safe workspace-scoped admission process; do not remove the network guard to make arbitrary URLs work.

### 2. Reusable context and source sets

Add source-set membership over existing watches, with workspace ownership and optional project/decision links. Store company instructions separately from evidence snapshots. Migrate additively, keep existing watch IDs and preserve pending-follow-before-save behavior. A decision retains the exact context/source versions used by each saved run.

A subscription may explicitly allow permitted future public excerpts to be analyzed for that watch’s summaries, instead of asking for a new consent modal on every refresh. This is a scoped product permission, not a claim about provider retention. Private connected sources need separate scope/access checks. Unreviewed arrivals remain in the update inbox and cannot silently enter a saved forecast.

### 3. Retrieval and normalization

Fetch only due/changed material where providers support conditional requests. Normalize stable IDs, canonical URLs, timestamps, text coverage and locators. Retain versioned evidence and transcript pointers. Deduplicate within a feed and group cross-source repetitions without losing attribution. Retry a failed source without duplicating items or decisions. Keep manual **Refresh now** as a recovery and demo path.

### 4. Decision relevance and impact review

Use the decision question, chosen metric, company context and current provenance to rank new evidence. Start with transparent topic/keyword matching and evaluate a bounded model classifier against labeled examples before enabling semantic matching broadly. A summary is not itself support for a numerical update.

A proposed signal link identifies the decision, saved run, affected field/assumption and expected snapshot. Recheck that snapshot when applying a change; stale suggestions need renewed analysis. Capture evidence that contradicts an assumption as well as evidence that supports it. Reuse the existing forecast validators and same-seed preview/save flow; do not build a second forecasting engine.

### 5. Digests and outcomes

Offer daily/weekly, company/decision-scoped digests containing meaningful new evidence, ignored/duplicate counts, coverage failures and a direct review action. Default to no automatic forecast changes. Add external Slack/email delivery only with explicit subscription settings and failure/deduplication checks. Record when the team revisits, saves a changed run, acts and later records an outcome.

## MVP scope and acceptance

The first release includes source sets/instructions, two verified RSS sources, reliable scheduled refresh, coverage/freshness status, a decision update inbox and one reviewed assumption-to-simulation revision. Podcast show notes can use the same feed path. YouTube discovery and one conference bundle are the next coverage gate, not a parallel full-media ingestion project.

Acceptance must demonstrate:

- Add a company source before saving a decision; reuse it on a second decision without duplicating the underlying watch.
- A due refresh runs after the browser closes and after a worker restart. Repeated delivery creates one evidence version and signal; transient failure recovers with clear status.
- Metadata-only, blocked, reference-only and unreviewed content cannot become unsupported forecast facts. Wrong-workspace users cannot retrieve source content or apply a suggestion.
- Every alert retains its URL/date and excerpt locator and names the relevant assumption/metric or explains that the connection is qualitative. Material numbers have reviewable support.
- Accepting a supported signal leads to review → unsaved comparison → explicit save, preserving the previous run. Dismissal changes no simulation.
- A quiet successful feed is distinguishable from a failed or stale feed. The UI never displays a false claim that a source was fully read or continuously monitored.

Proposed pilot gates, to agree with design partners before development: at least 95% successful scheduled retrievals across eligible supported sources over seven days; at least 80% of sampled surfaced updates judged relevant; fewer than 10% duplicate alerts; a PM can review a meaningful update and reach a new preview within five minutes. These are targets, not measured results or guarantees.

Recruit three design-partner teams for a two-week workflow pilot, each with one current decision, 5–10 trusted sources and one metric. Measure setup time, useful updates, time saved versus current research, reviewed revisions and voluntary return for a second decision. Follow longer-horizon outcomes separately. If people read digests but do not revisit decisions, narrow the use case or revise the value proposition before adding more connectors.

## Later opportunities

After source-monitoring reliability and repeat use are established, consider richer company-data integrations, source quality feedback, scenario sensitivity, assumption-level subscriptions, collaborative review and outcome-based calibration research. Full audio/video transcription, broad enterprise permissions, arbitrary agent actions, auto-publishing forecasts and more chart integrations are not MVP prerequisites.

The next approval should cover this bounded source-monitoring MVP and its pilot measures. This document is a polished proposal, not authorization to implement all listed work during the Phase 3 release.
