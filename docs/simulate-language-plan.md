# Conversational Simulate — Current Architecture

Updated November 28, 2026. Implemented behavior. [README](../README.md#deployment-and-verification) owns dated acceptance. Which account serves a turn, allowances and usage accounting are in [managed model access](managed-model-access.md); followed sources, updates and company context are in [source monitoring](source-monitoring.md).

## Interaction contract

The conversation interprets free-form questions, shorthand, corrections and grouped answers in context. The model returns the reply, draft edits, source basis, findings and optional related questions together. It can discuss a choice without editing the draft or asking a question. It captures alternatives and conditions already supplied rather than asking for a special grammar.

A card contains at most four related questions. Clarify a material ambiguity before unrelated intake. Distinguish the metric from its target, and a desired target from the no-change forecast. For example, a 50-million baseline and a no-launch endpoint of 60 million after six months imply monthly change of 1,666,666.67; this does not replace an 80-million goal. A contextual reply such as “relative” resolves the earlier ambiguity without repeating the numbers. Infer which metric direction is desirable when explicit, and explain business abbreviations when introduced.

Request company observations, documents, periods and constraints. Cookin’ develops supported option forecasts; asking users to invent option lift, ranges or failure probabilities is not the default. If company data is unavailable or insufficient after the upload/connect request, public research may provide labeled proxies. Unsupported company actuals remain unknown. See the [evidence contract](evidence-led-forecast-plan.md).

## One combined submission

- The card and composer share one submission path: filled current answers + free text + selected source IDs and eligible watch IDs. The backend loads allowed excerpts into the same model request. Blank and stale answers are omitted; an oversized combined message is rejected without truncation. A single clarification answer is sent as a plain reply ("relative"); several answers, and every details or data card, keep their question labels so values such as "500" and "4000000" stay tied to what was asked.
- Model history ends each assistant turn with the questions its card showed ("Questions shown: …"), kept inside the 2,000-character turn cap. The prompt treats a shown question as settled once answered, including "not sure" or a refusal, and never asks it again, reworded or as a request for the same data. A "not sure" field stays unset (no assumed default such as a flat trend), and "not sure" about whether data exists counts as declining it, so the next step is public research or Develop forecast · Thinking. If a new card still repeats an answered question word for word, the browser drops that field (`withoutAnsweredQuestions()` in `src/shared/chat-questions.ts`).
- File import can save an evidence version to the library, independently of a decision. Selecting an attachment does not call the model or create a decision. Pending follows are linked only on save.
- Selecting/removing evidence or changing analysis permission preserves partial answers. Changes to decision facts invalidate outdated cards. **Done · Back to chat**, **Continue questions** and chip removal make source selection reversible.
- Successful validated completion clears submitted text/answers. Stop, errors and retry retain them. Completed turns identify the source snapshots included. Turns citing a removed or revoked source are excluded from subsequent model history.

## Readiness and next actions

`src/shared/simulation-flow.ts` owns readiness diagnostics: required values, ordered ranges, source support and sourced limits. Readiness never comes from the model saying “complete.”

| State | What the user can do |
| --- | --- |
| Missing facts | Continue in chat, add company data, or open Review to see named blockers |
| Facts present; estimates/support incomplete | **Develop forecast · Thinking**, including with an empty composer, or **Review assumptions** |
| Checked draft ready | **Review assumptions** or **Preview simulation** directly below the reply; **Preview simulation** is the workflow bar’s one action |
| Preview opened, not saved | Keep chatting, edit, or explicitly **Save simulation** |
| Saved | **Export or share**, compare saved versions or continue chatting |

Review opens partial drafts and displays Not supplied rather than hiding the entry or rendering NaN. Preview remains disabled while blocked. Its footer keeps the preview action visible below long explanations. Ready drafts suppress optional question cards that would distract from preview.

The client prepares the deterministic result without database writes. Viewing the latest preview enables Save. A changed input invalidates the viewed preview; seed remains stable for comparisons. Server save rechecks the current source versions, engine, decision/prior-run ownership and watches, then recomputes the exact result in one idempotent transaction. Existing decisions append runs without overwriting history. `save-preview` is the only way a run is saved: Phase 7 retired the legacy background estimate (`preview-model`, `create-run`, `run-status`), whose last user was the demo’s sample review.

## Turn endpoint and validation

`POST /api/workspaces/:id/chat` checks exact origin, verified identity, membership, rollout eligibility and source permissions. Anonymous sample workspaces do not use this model endpoint. The feature flag is `COOKIN_SIMULATE_CHAT=1`; a nonempty optional workspace-ID list limits the rollout. The model account is Cookin’s managed account or the workspace’s own key (see [managed model access](managed-model-access.md)).

The payload contains the current nullable draft, its revision, latest message, bounded history and source references (attachments plus followed sources, including those followed through a collection). Limits are 6,000 message characters, at most 24 history messages within 24 KB, a 256 KB request body, up to 60,000 attachment characters and 12,000 reviewed-watch characters. Oversized selected attachments require a smaller selection. The server reads the body with a byte limit and validates the history size itself. Each send carries a `clientRequestId`; admission, concurrency and daily allowances are enforced durably in `model_requests` before any provider call.

One normal provider call returns JSON with reply first, text/option edits, grouped numeric values and their basis, findings, optional questions and an eligible research request. The server validates editable fields, IDs, numeric bounds, dependencies and source-supported endpoints, then applies changes atomically. One bounded repair can address a provider/validation error. Normal replies are not replaced by a fixed intake script. Structural correctness does not prove semantic understanding.

Only a validated complete response updates the draft. A reply for an older draft revision cannot overwrite newer edits. Source selection and permission changes participate in revision checks. Failed writes retain the working preview for correction/retry.

## Models and streaming

Current prompt: `simulate-chat-33`. Version 33 extends the settled-question rule to reworded requests for the same figure or data, keeps "not sure" fields unset, and treats "not sure" about whether data exists as declining it (Phase 7; before/after evidence in the README). Version 32 forbids asking an answered question again (rephrased or as a new card field) and tells Instant to point to Develop forecast · Thinking instead of postponing estimates with more questions. Since version 31 it adds the workspace’s company context (Sources → Company context) as a labeled, user-provided block: background for framing and terminology, never a cited source for a number. Cookin-provided AI uses DeepSeek; a workspace on its own key may choose DeepSeek or Groq.

| Mode | DeepSeek | Scope |
| --- | --- | --- |
| Instant | V4 Pro, thinking disabled, temperature 0.3; 5,500 output tokens, 60 seconds | Discussion, source facts, user-stated assumptions and simple contextual conversions |
| Thinking | Flash, reasoning enabled at low effort; 20,000 output tokens, 180 seconds | Develop/recheck source-led forecasts and calculations |

Groq GPT-OSS 120B is an alternative with low/medium reasoning effort and strict JSON output. It is not silently substituted for the chosen provider. A recent Groq request exceeded that account’s context limit, so current hosted acceptance must identify its actual provider. Non-thinking forecast trials had arithmetic errors despite valid schemas; Instant cannot introduce new unsupported forecast estimates.

The browser requests newline-delimited JSON events. Actual stages include source selection, public search, analysis, writing, repair and validation. DeepSeek’s public reply streams provisionally; raw reasoning is discarded. A heartbeat prevents a silent idle stream. Groq’s structured provider response is non-streaming, while application stage updates continue. HTTP clients without the streaming Accept header retain a JSON response.

Stop cancels the request without applying a partial draft. Changing active Thinking to Instant cancels and restarts the same submitted message after the client settles; Stop also clears a queued restart. Retry preserves the failed inputs. Reading earlier messages pauses autoscroll. An insufficient-credit error names the account problem instead of suggesting repeated connection retries.

## Storage and acceptance boundaries

Saved decisions and evidence use existing PostgreSQL tables. Numeric provenance retains source locators and actual supporting user statements; it is not a separate full conversation store. Unsaved transcripts, pending answers/follows and previews are page state and do not survive reload.

Tests under `tools/checks/` cover patches, permissions, combined submissions, readiness, stream cancellation and exact preview saving. `tools/evaluation/` contains live semantic/forecast fixtures. Run evaluations only with approved public or fictional inputs. [README](../README.md#deployment-and-verification) records the release fingerprint, environment and checks; older prompt counts and latency observations are historical, not acceptance for the current prompt or provider.
