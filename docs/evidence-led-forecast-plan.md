# Evidence, Forecasts and Traceability

Updated November 30, 2026. The current contract for every release since Phase 3. Conversation/mode details live in the [conversation architecture](simulate-language-plan.md); release status lives in the [README](../README.md#deployment-and-verification).

## What Cookin’ predicts

The user provides a decision, alternatives, comparison metric/goal, company actuals and relevant source material. Cookin’ develops conditional low/likely/high incremental effects and a modeled chance of no additional impact. Users can override assumptions directly, but are not required to invent the forecast themselves.

A metric names what is measured; target names the desired value at the horizon. Lower cost, churn or regulatory risk uses a lower-is-better objective. An agreed ordinal risk score is a scenario convention, not a calibrated probability of a real incident. Do not turn qualitative words into arbitrary quantitative claims.

The information sequence is company records first, then public research if the user cannot provide them or supplied data remains insufficient. Missing-data questions name the records, period and analytical purpose and offer upload/connect actions. Company actuals described in chat can support a forecast. An industry benchmark remains a dated proxy with population/context limitations.

## Numerical provenance

| Kind | Meaning |
| --- | --- |
| Reported | A figure stated in a selected source, retaining the evidence version and exact excerpt locator |
| User-provided | An actual indexed user statement or explicitly labeled direct draft edit; not verified company reporting |
| Calculated | Checked arithmetic supported by cited operands, a user statement or traced input dependencies |
| Estimated | A model scenario judgment with support and explicit assumptions; the cited source is not claimed to report the forecast |

The server binds source references to the original stored excerpt; the model does not invent quotation text. Both evidence ID and locator must match the same eligible source. Reported figures must be supported by that passage. Calculations keep substituted equations. A goal or time horizon alone is not evidence for an option’s effect.

Direct observations/user inputs are dependency roots. Redundant numeric self references are normalized, while meaningful dependencies remain. Inconsistent duplicate updates, genuine cycles, unsupported input references and stale snapshots are rejected. Changes in metric, units, values or option conditions can invalidate dependent support; missing values and stale support remain visible in review.

Targets and estimates are independent. Do not increase assumed effects merely to meet a goal. Derive a feasible status-quo endpoint first, then incremental option effects. Include retained and displaced capacity, demand, volume and cost mechanisms. Savings do not become additional sales without support. A keep-current-operations option has zero incremental effect, making its separate execution-risk setting inapplicable.

Source-supported final metric boundaries are stored as findings, not as incremental effects. Capacity, demand and intrinsic rate/score limits apply to final endpoints, including the no-additional-impact branch. Internal repair retains discovered source limits. Validation checks consistency against extracted bounds; it does not prove that the source interpretation or causal model is right.

## Simulation and explanations

`src/shared/simulation.ts` remains the same seeded engine: 1,500 draws per option, triangular incremental effects, a no-additional-impact branch and a linear ramp to the horizon. The baseline is a fixed additive monthly path. The chart shows medians and the 10th–90th percentiles; chances of hitting the target are conditional on assumptions. It does not model baseline uncertainty, arbitrary setup-delay dynamics or learned/calibrated probabilities.

Every result-table value opens the baseline path, effect range, risk branch, calculation and supporting records. Findings distinguish observations from inferences. Chart and table use the same input. The UI explains which option and metric a risk refers to: a 20% chance of no additional effect keeps the status-quo path in those draws; it does not set the total metric to zero. Target-hit probability is a separate calculated result.

`src/shared/simulation-flow.ts` combines schema and provenance checks. The application shows the actual next step even if model prose is misleading. Partial review opens without validation success. A checked draft prepares an unsaved preview; changing it removes save eligibility until a new preview is viewed. `save-preview.ts` recomputes the result and atomically saves the decision/run and confirmed watch associations with an idempotency hash. Existing-decision revisions retain earlier runs and check any prior-run link belongs to the same decision/workspace. **Reuse in a new decision** keeps the option IDs, so supported values carry over; model estimates that depended on the original question ask for review under the new question, and evidence the new decision cannot use is dropped.

## Evidence access and privacy

Local files are parsed on the device. The user previews and saves selected excerpts to workspace storage. Supported imports include CSV, XLSX, DOCX, PDF/OCR, text, Markdown, HTML, VTT and SRT. Original local files are not uploaded by this flow. Saved records retain original URLs/dates when supplied and locators such as row, page, speaker, session or timestamp.

Selected attachment text and eligible reviewed source-update excerpts are sent with chat to the AI model serving the workspace (Cookin’s managed account or the workspace’s own key). Each file’s **Allow AI to read** permission applies to company and public material; a source may grant it to its new items, but review still gates use. When a source is imported again, the box starts from its current setting, and the choice made in that import applies, even when the content is unchanged. Files the AI can’t read, new or dismissed updates and headline-only items do not enter chat context. Source removal/revocation also excludes previously cited turns. Membership, ownership and eligibility are checked before the provider request.

The inline data-use note and expanded explanation describe these behaviors. There is no first-send modal or cookie banner representing analysis permission. Do not promise zero provider retention, no training or exclusive use without verified policy. Chat uses only each item’s **Allow AI to read** permission. The private-model approval (`workspaces.private_model_approved`) governed the background estimator retired in Phase 7, and no model call reads it now.

Shared reports omit raw excerpts, quoted chat statements and internal findings. Detailed trace views remain workspace restricted. A source citation enables review, not a guarantee that a conclusion is true. User confirmation does not convert a model estimate into a source observation.

## Public research and recurring sources

Fallback research uses DeepSeek Search/Fetch with at most two public queries per turn. Uploaded files are not attached to search requests; query instructions exclude private figures/content and confidential identifiers. Retrieved page excerpts, original URLs and dates become versioned public evidence. Search summaries alone cannot support numerical claims. Failure/no usable text leaves a named gap rather than fabricated support.

Followed sources and direct imports use allowed or admin-admitted HTTPS hosts, public-address validation, validated redirects and response-size limits. Feeds may supply full article text, summaries, show notes or publisher transcripts; YouTube supplies descriptions; publisher indexes can be headline only. A headline-only update cannot be attached or reviewed for impact until supporting text is imported. Discovery, captured text and model-analysis permission are separate states. [Source monitoring](source-monitoring.md) owns coverage, refresh and review rules.

A reviewed update that a saved run includes is linked to that run (`decision_signals.resulting_run_id`, shown as “Revised after”); earlier runs never change. A failing or stale source is shown as such, never as having no new items.

## Storage and verification

Provenance is stored in the existing JSON draft/run snapshots; there is no independent JSON database. The SQL schema remains in `netlify/database/migrations/`. Relevant tables are `evidence_versions`, `watches`, `watch_targets`, `source_sets`, `decision_signals`, `decisions`, `runs`, `decision_choices`, `outcomes`, `report_access` and `deliveries`.

Saved runs freeze source snapshots, their original classifications, seed and result. Legacy forecasts remain readable and disclose missing detailed provenance. Private provenance stays marked for report redaction. Model account, usage and prompt metadata remain distinct from a manual scenario.

Verification separates deterministic checks, live semantic evaluation and hosted acceptance. Source-reference checks alone cannot detect every misread observation or invalid causal assumption. Synthetic unit cases and the fictional Cedar Bags workflow do not establish real-company prediction quality. The offline `npm run benchmark` (`assess()`) keeps the recorded 18/20 usability and zero-fabrication threshold for adding a model to the `COOKIN_PRIVATE_MODELS` allowlist; no current private-data pass is claimed. See [README](../README.md#deployment-and-verification) for exact release evidence and remaining boundaries.
