# Cookin Managed Model Access and Credential Hosting Plan

November 27, 2026 · Proposed Phase 3.1 · Implementation begins after plan approval.

## 1. Outcome and scope

An eligible team member signs in at **app.usecookin.com**, opens an enabled workspace and can immediately chat, develop an evidence-led forecast, review assumptions, preview, revise, save and open the export entry. Customers do not supply personal model API keys. Cookin pays for an explicitly approved model service and controls its usage.

Cookin still needs a provider credential on trusted infrastructure. This plan puts a **new Cookin-owned credential** in an isolated model broker, separates it from the main application's build and database, and limits the spending that a compromised application credential can cause. It reduces exposure; cloud-administrator compromise and application compromise remain risks.

The first release serves approved pilot workspaces using fictional or approved public inputs. Processing real company confidential information requires a separate provider data-handling and application-security acceptance gate. Ordinary users retain the existing per-file analysis permission and inline data-use explanation; there is no new first-send consent modal.

The [README](../README.md#deployment-and-verification) owns current deployment and acceptance evidence. The [conversation contract](simulate-language-plan.md) and [forecast traceability contract](evidence-led-forecast-plan.md) remain authoritative for product behavior. [Company source monitoring](simulate-chat-plan.md) follows this delivery gate.

Review route: [architecture](#2-architecture-decision) → [credential boundaries](#3-credential-ownership-and-trust-boundaries) → [backend contract](#4-backend-request-and-routing-contract) → [cost controls](#6-durable-usage-and-financial-controls) → [implementation](#10-implementation-work-packages) → [acceptance](#11-test-and-evaluation-plan) → [release and recovery](#12-release-rotation-and-recovery).

### Definition of success

- A fresh eligible workspace can use real model chat without a model connection in its `connections` table or an API-key form in onboarding.
- Real provider requests, usage receipts and the completed production browser flow establish acceptance. A manual scenario, mock response, configured flag or healthy deployment does not satisfy this gate.
- Provider keys are absent from the browser, Railway web-service variables, application database, source bundles and application logs.
- The broker enforces allowed routes, workspace eligibility, concurrency and conservative cost reservations independently of the web service.
- Existing source permissions, adaptive questions, streaming, Stop/Retry, deterministic preview/save parity and historical runs continue to work.

### Current gaps verified in the repository

| Area | Current behavior | Required change |
| --- | --- | --- |
| Model resolution | `approvedModel()` reads an encrypted workspace connection. Environment-key fallback is enabled by `COOKIN_LOCAL_DEV`; hosted managed credentials are absent. | Add an explicit managed execution path without loading a provider key into the web process. Reject development fallback in production. |
| Onboarding | The QA workspace uses **Manual assumptions**. Settings asks an admin to save a model key. | Provision managed access for approved workspaces; show availability and allowance rather than a required provider-key form. |
| Admission control | `simulate-chat.ts` keeps a 15-turn/minute counter and one active request per workspace in a process-local `Map`. | Use durable admission state that survives restarts and concurrent web instances. |
| Request identity | Chat requests have a draft revision but no durable client request ID. | Add request identity, duplicate handling and per-attempt accounting. |
| Billing | Chat logs aggregate tokens. Background assessment has an estimated-cost function; neither implements a shared spending ceiling. | Enforce a versioned tariff and reservations for every completion, repair, search and fetch. |
| Request bounds | The route checks 256,000 bytes after `request.text()` has read the body. History trimming is performed by a client helper. | Bound incoming reads and enforce history/payload limits on the server. |
| Dependencies | The recorded production audit has 63 advisories, including 37 high, with a large legacy Netlify dependency graph. | Triage actual reachability and fix or isolate the relevant production exposure; do not run an unreviewed forced upgrade. |

## 2. Architecture decision

**Recommend a small Cloudflare Worker model broker, with a SQLite-backed Durable Object for admission and spending reservations.** Keep Next.js and PostgreSQL on Railway. Keep decision interpretation, provenance validation and simulation in the existing application.

The broker is a small server that adds Cookin's provider credential only to approved calls. The Durable Object is its persistent, consistent counter: concurrent requests and restarts must see the same allowance. In this plan, an **actor** means the signed-in user, and the **minimum viable product (MVP)** means the first controlled pilot release described here.

```mermaid
flowchart LR
    U[Signed-in browser] -->|Cookin session and chat request| W[Railway Next.js backend]
    W -->|Membership, access policy, request metadata| D[(Existing PostgreSQL)]
    W -->|Access service authentication and bounded request| B[Cloudflare Worker model broker]
    B -->|Reserve and settle usage| Q[(Durable budget governor)]
    K[Worker runtime provider secret] --> B
    B -->|Fixed authenticated API routes| P[DeepSeek API]
    P -->|Streaming response| B
    B -->|Streaming response and safe receipt| W
    W -->|Validated reply and draft updates| U
```

The broker receives the model payload, so Cloudflare becomes an additional processor of selected chat/source content. Provider and hosting data-handling terms must be reviewed before a confidential-data pilot. The broker has no connection to Cookin's PostgreSQL database and cannot load arbitrary company records.

### Alternatives and reasons

| Option | Benefit | Exposure or limitation | Decision |
| --- | --- | --- | --- |
| Personal key in workspace Settings | Already implemented | Stores a personal credential in Cookin and relies on the web application's encryption key at runtime. | Exclude from normal managed onboarding; do not migrate the existing local personal key. |
| Cookin key in the Railway web service | Fewest code changes | The provider key is available to the same application/build dependency graph. Sealing limits read-back, not runtime use. | An operator-approved short-lived alternative, not the default design. |
| Cloudflare AI Gateway directly from Railway | Managed key storage and existing monitoring features | Its Run token is account-scoped; built-in spend limits are eventually consistent. Defaults and routing need careful review. | Evaluate later; do not give Railway an account-wide AI Gateway token for the first release. |
| Isolated Worker and durable governor | Narrow API, provider key outside the web service, atomic local reservations | Adds a small service, operational ownership and another data processor. | Recommended for this pilot. |

Railway documents that variables, including sealed values, are supplied to builds and deployments. Its November 10 report describes the October 21 incident involving customer variables. These facts support separating the provider credential from the web deployment; they do not establish that Cookin was affected. [Railway variables](https://docs.railway.com/variables), [Railway incident report](https://blog.railway.com/p/incident-report-october-security-incident).

Cloudflare documents that AI Gateway Run permissions cover every gateway in an account. Its spend limits record cost after completion and can overshoot during concurrent requests. An isolated broker can expose a narrower contract and reserve costs before dispatch. [Gateway authentication](https://developers.cloudflare.com/ai-gateway/configuration/authentication/), [spend-limit semantics](https://developers.cloudflare.com/ai-gateway/features/spend-limits/).

This is one broker, one governor per environment and a small set of fixed routes. A general model platform, arbitrary proxy, multi-provider auto-router and autonomous tool executor are outside the first release. This Worker is not the Phase 4 source-monitoring scheduler or background-job dispatcher.

## 3. Credential ownership and trust boundaries

Create a dedicated Cookin provider account or a genuinely isolated provider billing allocation, subject to the provider's available controls. A second key in a personal account may still share its balance. Verify the financial isolation rather than assuming that a new key creates it.

| Credential or configuration | Location | Who can use it | Boundary |
| --- | --- | --- | --- |
| New Cookin DeepSeek provider key | Worker runtime secret binding | Broker runtime and authorized operators | Never sent to Railway, the browser, PostgreSQL, prompts or release artifacts. |
| Restricted relay credential: Cloudflare Access service-token ID and secret | Access control plane; sealed Railway service variables | Cookin web backend | Access policy permits only this broker. The token remains sensitive and can consume its allowed budgets; it is not a provider or cloud-administration key. |
| Worker deployment/administration credentials | Operator-controlled deployment environment | Authorized operators | Not available to the web service or normal workspace admins. |
| Broker allowlist, caps and tariff version | Operator-reviewed broker configuration | Broker/governor | The application cannot raise these limits or register new workspaces through the data API. |
| Existing auth, encryption and database credentials | Existing environment | Existing backend | Preserve during migration. They do not become model credentials. |
| Customer browser | Existing session only | Signed-in user | Receives no provider, relay or deployment credential. |

Workers secrets are encrypted bindings accessible to Worker runtime code. Use secret bindings rather than plaintext `vars`, checked-in configuration or build variables for provider credentials. Keep the broker package independent of the main app's dependency tree. A malicious broker deployment could still read its runtime secret, so operator access, deployment review and account protection are part of the boundary. [Workers secrets](https://developers.cloudflare.com/workers/configuration/secrets/).

Use narrowly scoped operator access, protected deployment credentials, log redaction and a practiced revocation procedure. Encryption at rest alone is insufficient when the running application can decrypt a credential. [OWASP secrets-management guidance](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html).

### Service authentication

Protect this Worker, including its production and preview URLs, with an Access **Service Auth** policy admitting only the dedicated production service token. Development and QA use their own policies/tokens. This authenticates Cookin's backend service; it does not replace Google sign-in or workspace membership checks. Railway sends the service-token ID and secret in Access headers. Do not send these headers onward to DeepSeek. [Access service tokens](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/), [Worker protection](https://developers.cloudflare.com/workers/configuration/cloudflare-access/).

The Worker validates the signed Access assertion, including signature, expected issuer, application audience and expiry, before admission. Use a maintained verification library and rotating public keys. Merely finding a header is insufficient. Protect or disable alternate hostnames; prove that an unprotected preview cannot invoke a billable route. Service authentication must return a rejected request rather than following a login redirect. No additional customer login or product-domain DNS change is needed for this server-to-server path. [Assertion validation](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/).

Proposed server configuration: Railway receives `COOKIN_MODEL_BROKER_URL`, `COOKIN_BROKER_ACCESS_CLIENT_ID` and `COOKIN_BROKER_ACCESS_CLIENT_SECRET`. Only the Worker receives the new provider secret. Keep these names out of `NEXT_PUBLIC_*`. Access service authentication adds no second custom shared-password protocol. Confirm plan support and all-URL protection in the compatibility spike before committing to this host.

### Threats and remaining exposure

| Failure | Protection in this plan | Remaining exposure |
| --- | --- | --- |
| Browser compromise or stolen session | No provider or relay credential is delivered to the browser; backend membership and quotas still apply. | An attacker may act as the user or read content available in that session. |
| Web-service or build compromise | The main deployment has only a restricted relay credential, with independent broker caps. | Company data and existing connector/auth secrets in the web application's trust boundary still require protection. |
| Relay credential stolen | Fixed operations, broker workspace allowlist and global reservations limit authorized use. | The attacker can consume the allowed budget and spoof caller identities; revoke the token. |
| Broker or cloud-administrator compromise | Separate credential/deployment scope and a dedicated provider allocation reduce impact. | Runtime code or a privileged operator may extract the provider key. Broker quotas cannot constrain direct provider calls with it. |
| Malicious source text | No secret-reading tools, caller-selected URLs or permission changes are exposed to the model. | Semantic data leakage is still possible; validate research queries and preserve source permissions. |
| Logs or backups disclosed | No managed provider key or raw prompt/reply belongs in request ledgers or content logs. | Existing application/connector storage and host diagnostics have their own retention and security requirements. |

### Provisioning rules

1. Obtain owner approval for the dedicated account/key, initial funding and Cloudflare plan costs. Do not copy the local personal key, including into a different hosting variable.
2. Confirm the Workers/Durable Objects/Access plan, payload processing cost, streaming support and regional/data-handling implications in a compatibility spike. DNS ownership alone does not approve this processing use.
3. Deploy reviewed broker code with a fake upstream first. Add the real provider secret through the operator's secret-management interface for the approved live canary.
4. Give the web service the dedicated Access service token after verifying its Service Auth policy on every broker URL. Never use a Cloudflare account administration or account-wide AI Gateway Run token as the relay credential.
5. Keep development, QA and production credentials, governors, budgets and allowlists separate. Local development uses fake broker secrets or an explicitly local provider account.

## 4. Backend request and routing contract

Preserve `POST /api/workspaces/:id/chat` and the current newline-delimited JSON stream. The browser continues sending chat text, current draft/revision, bounded history and selected source references. Add a `clientRequestId` generated once for an intentional submission. A network retry retains that identity to check duplicate state; it does not automatically authorize another provider attempt. Regeneration after a completed or uncertain billed call requires an explicit new submission and new ID.

### Ordered request path

1. Verify exact origin, verified identity, membership, rollout eligibility and the workspace's managed-AI entitlement.
2. Read the request with an enforced streaming byte limit; validate strict schema and server-side history limits. A `Content-Length` header is only an early rejection hint.
3. Load source versions from the authorized workspace. Check analysis permission, reference-only status, reviewed-watch eligibility and decision ownership before including text.
4. Claim the request identity in PostgreSQL using the authenticated actor, workspace and payload fingerprint. Record no raw chat text in that ledger.
5. Select the operator-approved route and prepare the existing system prompt, context and structured-output contract. Credentials are never prompt content.
6. Ask the broker to reserve the logical turn and physical attempt. Access authenticates the service token; the Worker verifies the assertion, validates its own workspace allowlist and checks all budgets atomically.
7. The broker constructs fresh upstream headers and calls the fixed provider URL. It streams the response without buffering the full output or storing its contents. A bounded stream parser extracts final usage/provider request identifiers for settlement; application parser behavior remains unchanged.
8. The existing application parser emits public reply/stage events and discards raw reasoning. Existing validators check draft values, citations, dependencies and sourced limits.
9. Settle known provider usage, or conservatively retain the reservation when usage is unknown. Finish the request ledger and return one validated completion.
10. Apply the result only if the expected draft/source revision still matches. Preview and save remain separate explicit actions.

### Broker operations

| Operation | Allowed upstream route | Important constraints |
| --- | --- | --- |
| Completion | `POST https://api.deepseek.com/chat/completions` | Fixed mode/model presets; bounded messages/output; streaming supported. No arbitrary upstream headers, URLs or native autonomous tools. |
| Public search | `POST https://api.deepseek.com/v1/tools/search` | Safe public query only; fixed result count and per-turn call cap. No files, full chat payload or private original-question field. |
| Public page fetch | `POST https://api.deepseek.com/v1/tools/fetch` | Validated public HTTPS URL from the approved research flow; bounded result and per-turn cap. |

The standalone search/fetch endpoints share provider authentication but have their own billing. Route both through the broker so they cannot bypass admission or retain a provider key in the application. [DeepSeek Search and Fetch](https://api-docs.deepseek.com/guides/search/).

The broker accepts opaque actor/workspace IDs, logical request ID, attempt ID, policy version, operation, mode and the bounded operation payload. It rejects unknown operations, arbitrary model names, custom authorization headers, client-selected upstream endpoints and caller-supplied budget overrides. Disable upstream redirects; never forward browser cookies. The governor binds a logical request to its workspace, actor, mode and payload fingerprint; reusing an attempt ID cannot create a second upstream dispatch.

Return sanitized request/attempt IDs, route/model/prompt versions, usage, tariff version and settlement status to the application. Keep the budget receipt independent of the model's JSON: a hallucinated token count or cost is not accounting evidence. If the application disconnects, the broker still settles any usage it actually receives within its bounded execution lifetime; otherwise the reservation remains uncertain.

Keep internal provider-stream frames and the final broker usage receipt distinguishable. The common transport adapter consumes that receipt separately from the model text; it never appends accounting JSON to the assistant reply or exposes provider headers to the browser. A missing receipt is an uncertain settlement, not a zero-cost call.

Managed access does not fall back to a workspace key, a development environment key, Groq, a cheaper model or another billing account when the selected route fails. Such changes need an explicit operator policy and their own acceptance.

### Application API additions and failures

Add `GET /api/workspaces/:id/ai-status` for authorized members. It returns safe availability, entitlement mode, remaining count allowance and reset time; it does not reserve capacity or guarantee that the next request will pass admission. Use `Cache-Control: no-store`. Preserve the chat route and add fields to its strict schema deliberately rather than allowing arbitrary extra properties.

Use typed error codes with a safe message, request ID and retry disposition. Before streaming starts, return the appropriate HTTP status. After streaming has started, emit the equivalent typed error through the existing newline-delimited stream instead of trying to change the HTTP status.

| Code | HTTP status before streaming | Recovery |
| --- | --- | --- |
| `AUTH_REQUIRED` / `WORKSPACE_FORBIDDEN` | 401 / 403 | Sign in or resolve membership; no provider call. |
| `AI_ACCESS_DISABLED` | 403 | Explain workspace availability and offer manual assumptions. |
| `AI_RATE_LIMITED` / `AI_ALLOWANCE_EXHAUSTED` | 429 | Show a safe retry/reset time; no provider call. |
| `AI_REQUEST_IN_PROGRESS` / `AI_REQUEST_CONFLICT` | 409 | Reconcile the existing ID or submit an intentional changed request. |
| `AI_CONTEXT_TOO_LARGE` | 413 | Reduce selected context; retain form, text and sources. |
| `AI_UNAVAILABLE` | 503 | Preserve inputs; route provider authentication/credit details only to the operator. |
| `AI_OUTPUT_INVALID` | 502 | Apply no draft patch; a new billed generation requires explicit action. |
| `AI_RESULT_UNRECOVERABLE` | 409 | Explain the completed/uncertain attempt and offer an explicit new generation. |

The retry disposition distinguishes `retry_same_id_before_dispatch`, `wait`, `retry_after`, `start_new_request` and `fix_input`. Never infer permission for a new billed call solely from an HTTP 5xx or the user's unchanged text.

### Initial model routes

| Mode | Preserve for the first compatibility test | Application scope |
| --- | --- | --- |
| Instant | `deepseek-v4-pro`, thinking disabled, temperature 0.3, maximum 5,500 output tokens | Discussion, source facts, user-provided assumptions and simple contextual conversions. |
| Thinking | `deepseek-flash`, thinking enabled at the current low effort, maximum 20,000 output tokens | Source-supported forecasts and calculations. |

Keep prompt `simulate-chat-30` for the first transport migration. Verify these parameters against the live API before enabling billing. Record the requested alias and any actual model/version information the provider returns; an alias can change behind the same name. Do not combine this infrastructure change with a broad prompt or model-quality rewrite.

## 5. Access, database and compatibility changes

The pilot supports **eligible users in approved workspaces**, rather than unlimited free inference for every new Google account. Once provisioned, those users only need to sign in. New workspace creation does not mint a fresh AI budget or self-approve managed access.

Add an ordered migration under `netlify/database/migrations/`; retain that historical directory on Railway. Proposed tables:

| Table | Minimal fields | Purpose |
| --- | --- | --- |
| `workspace_ai_access` | Workspace FK; enabled state; managed/legacy credential mode; policy version; approved data policy; operator audit timestamps | Makes managed eligibility explicit and independent of `model_provider` or a personal connection. |
| `model_requests` | Request UUID; workspace/actor; client request ID; keyed payload fingerprint; expected draft revision; route/prompt versions; status; lease; token/cost receipt metadata; timestamps | Durable duplicate handling and operational evidence without storing prompts or replies. |

Use a unique constraint on `(workspace_id, actor_id, client_request_id)`. Bind the payload fingerprint to the mode, message/history, draft revision, selected evidence/watch versions and prompt/route version. Reusing an ID with different inputs returns a conflict before provider dispatch.

Use a separate environment-scoped keyed digest for request fingerprints rather than logging content or reusing the authentication/encryption key. Keep access states explicit (`disabled`, `enabled`, `suspended`) and ledger states distinct (`accepted`, `running`, `completed`, `failed`, `cancelled`, `usage_unknown`). Failure to reach the governor blocks new billed dispatch; it does not bypass limits. A ledger or settlement error leaves existing reservations intact for reconciliation.

PostgreSQL owns application access and request metadata. The governor owns admission, counters and reservations. Provider billing records remain the final accounting reference. Do not create competing spending authorities in both stores.

Migrate additively with managed access disabled by default. Enable only the reviewed QA workspace initially. The broker's empty allowlist **denies all**; do not copy the existing chat rollout flag's empty-list-means-all semantics. Both application entitlement and broker admission are required.

Keep existing Slack, Linear, Notion, Datawrapper and source connections unchanged. Retain any legacy model ciphertext without decrypting/copying it into managed hosting. Normal managed Settings omits model-key submission; server-side connection and model-settings actions also enforce the selected credential mode. Any retained bring-your-own-key path is an explicit advanced legacy choice, not a fallback.

Existing background assessment and public research are additional model callers. Centralize their transport contract. Background managed execution stays disabled until its worker identity, separate job budget and dispatch path are accepted; it must not inherit an unlimited interactive key.

## 6. Durable usage and financial controls

Use one SQLite-backed Durable Object governor per environment. Its transaction checks all applicable counters and creates a reservation before dispatch. Keep provider HTTP calls in the Worker, outside the governor transaction, so a long Thinking call does not block unrelated admission. Durable Object storage provides transactional, strongly consistent operations for this design. [Storage semantics](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/).

The instance name and namespace are operator-controlled constants. Redeployment, policy updates and key rotation do not create a fresh governor or reset counters. Browser input cannot select an environment or governor ID.

### Proposed pilot defaults

These are operator ceilings for review, not customer pricing or approved expenditure.

| Control | Starting proposal |
| --- | --- |
| Access | Approved workspace allowlist; verified members only; public samples remain guided |
| Concurrent logical turns | 1 per actor; 1 per workspace; 4 globally |
| New-turn burst | 5 per actor/minute; 10 per workspace/minute; 60 globally/minute |
| Daily logical turns | 50 per actor; 200 per workspace; 500 globally; actor quota spans workspaces |
| Estimated-spend ceilings | USD 5 per actor/day; USD 10 per workspace/day; USD 20 globally/day; USD 50 globally/month |
| Physical attempts per logical turn | At most 3 completions including research continuation/repair, 2 searches and 2 fetches; no more than 7 total upstream calls |
| Shared turn deadline | Preserve 60 seconds for Instant and 180 seconds for Thinking across all attempts, not a fresh timeout for every child call |
| Initial funding | Owner-approved small Cookin allocation; no automatic replenishment assumed |

Use integer micro-USD (one millionth of a US dollar) for calculations. Increment logical-turn counters once; reserve and settle each physical call separately. Enforce both count and estimated-cost controls. A provider rate limit is not a Cookin spending limit. Define daily/monthly boundaries in UTC; display the user's local reset time in the UI. Calls admitted before a boundary retain their reservation against that period until settled, rather than being refunded at midnight.

Model spending caps do not cap Cloudflare hosting charges. Protect the Worker with Access before it executes, set the plan-supported request/CPU controls, monitor Worker/storage charges and include hosting in operator cost alerts. Do not promise a universal hard dollar cap where the host offers only notifications or eventual accounting.

### Reservation and settlement

Maintain a reviewed tariff keyed by provider, exact requested model and effective date. Reserve at conservative peak/cache-miss pricing; settle downward only with valid usage. Until a verified tokenizer supplies a trustworthy input bound, reserve against the route's published maximum input context plus its enforced output cap. This over-reserves during execution but releases the difference after known usage. Size pilot ceilings above the largest individual reservation.

For example, the November 27 published 1M context and peak rates give conservative per-completion bounds of about **USD 1.342 for Instant** and **USD 0.324 for Thinking** with the proposed caps; round reservations upward to USD 1.35 and USD 0.33. Reserve USD 0.001 per standalone search/fetch. Revalidate reasoning-token accounting, model limits and rates before activation. [DeepSeek model and tool pricing](https://api-docs.deepseek.com/quick_start/pricing/).

These reservation amounts are not typical-turn estimates. For illustration, at those same peak rates, an Instant call with 10,000 uncached input tokens and 1,500 output tokens costs about USD 0.01914; a Thinking call with 30,000 input tokens and 5,000 charged output tokens costs about USD 0.015. These are arithmetic examples, not measured Cookin averages. A logical turn may include multiple calls. Forecast the pilot's actual monthly requirement from canary receipts, adding research, hosting and applicable charges before increasing its approved allocation.

Budget reservations are conservative controls, not a claim that future provider invoices cannot differ. Expired or unverified tariff policy disables billed admission. A dedicated provider allocation and its actual billing controls are a separate protection if the broker or provider credential is compromised.

For each attempt, store `reserved`, `sent`, `settled`, `rejected_before_send` or `usage_unknown`. Capture charged completion/reasoning tokens, not just the visible reply. A timeout, process crash, cancellation or missing final usage after dispatch retains the reservation. Lease expiry is a reconciliation trigger, not permission to refund an uncertain call. Reconcile against provider records where available; otherwise finalize a conservative charge against the relevant allowance and alert the operator. Do not delete an unresolved attempt and thereby restore its allowance. Concurrency leases expire only after the broker-enforced upstream deadline and abort margin; a web restart cannot immediately free an active provider slot.

All applicable workspace/global caps must be checked in the same admission transaction. Concurrent attempts, duplicate retries, midnight/month boundaries and a restarted web instance cannot spend the same allowance twice. Actor-level controls trust the web backend's identity assertion; a compromised backend can impersonate users. The broker's fixed workspace allowlist, route restrictions and global caps remain independently enforced.

## 7. Retries, cancellation and failure recovery

| Event | Required behavior |
| --- | --- |
| Same ID and same inputs while active | Return an in-progress/conflict state; dispatch no duplicate provider call. |
| Same ID with changed inputs | Reject before billing; an intentional edit creates a new request ID. |
| Same ID after a confirmed pre-dispatch rejection | Allow a same-ID retry only if inputs/policy still match and no attempt was sent; recheck entitlement and budgets. |
| Same ID after an uncertain or failed dispatched attempt | Return its recorded disposition; never silently restart billing. An explicit new generation uses a new ID. |
| Valid response already received in this tab | Reuse the client's validated result; do not regenerate under the same ID. |
| Server completed but the response was lost | Explain that the prior response cannot be recovered in the MVP. Keep input in the tab; an explicit new response gets a new ID and reservation. |
| Malformed structured output | At most one bounded repair inside the shared attempt/deadline budget; apply no partial draft. |
| Ambiguous network failure after dispatch | Mark usage unknown. Do not automatically issue a second billable completion. |
| Stop | Cancel application/broker streaming and attempt upstream abort; retain uncertain billing reservation. Preserve text, card answers and sources. |
| Thinking changed to Instant | Cancel the old logical request, then start a new request ID for the same submitted inputs in Instant. Both may incur provider cost; the old partial draft cannot apply. |

The first release persists request **metadata**, not full conversation content or replayable model output. This preserves the current page-state conversation boundary and avoids adding an unverified response-retention/cleanup system. Later encrypted response replay would need an explicit retention policy and a proven purge job before it can promise expiry.

Keep application request IDs distinct from provider attempt IDs. The ledger must not claim exactly-once provider billing: a provider may have accepted a request whose response was lost. Clearly rejected pre-dispatch attempts can release their reservation; uncertain attempts cannot.

## 8. Payload security and source privacy

The existing business validators remain in the application. Security limits must not reintroduce rigid question scripts or require users to predict option effects and failure probabilities.

- Enforce the current 6,000-character message, 24-message/24,000-byte serialized history and 256,000-byte incoming request limits on the server. Source inclusion remains bounded to 60,000 selected attachment characters and 12,000 eligible watch characters.
- Bound the final provider payload separately, initially at 1 MiB including server-loaded sources and the system/schema prompt. Reject an oversized selection before spending; do not silently discard important excerpts. Benchmark this bound against the chosen Worker plan.
- Bound upstream response bytes and individual stream frames without breaking normal reasoning/JSON streams. Measure the current maximum-output fixture before setting the production limit.
- Keep source text untrusted. Prompts cannot authorize secret access, change provider URLs, grant workspace access or send exports. Broker credentials never enter a model's messages.
- Research starts after the company-data request when data remains unavailable/insufficient. Build queries from public entities/topics; exclude uploaded files, private financial figures and confidential identifiers. If safe public search terms cannot be established, ask a focused clarification in chat. Prompt instructions alone do not constitute verified data-loss prevention.
- Apply public URL validation and bounded response handling to fetch operations. A search summary or inaccessible page remains insufficient numerical support.
- Source revocation/removal prevents new use and excludes ineligible prior turns under existing rules. It cannot retract information already processed by a provider.

Broker request/response content logging is off. Store only pseudonymous actor/workspace identifiers, IDs/fingerprints, route version, timings, status and usage metadata. Redact provider authorization, Access headers/assertions, cookies, connection URLs, raw provider errors and exception request objects. Do not log raw reasoning. Proposed request/usage metadata retention is 30 days, with a verified cleanup procedure and separately documented backup retention. The MVP uses an operator-run cleanup command with a recorded run; do not claim automatic expiry before a scheduler is deployed and tested. Prune finalized attempt metadata only after preserving period totals and unresolved reservations. Saved decisions and their provenance follow their separate existing product-retention rules.

Per-file permission is not proof of a provider's no-training/no-retention policy. Before real confidential data is admitted, verify the applicable API agreement, retention, training use, regions, deletion process and subprocessor chain for both the provider and broker host. Until then, real-provider acceptance uses controlled fictional/public data.

## 9. User and operator experience

### Ordinary team member

The member signs in, enters an enabled workspace and uses the current chat. Keep **Instant**, **Thinking**, source selection, related question cards, **Review assumptions**, **Preview simulation**, **Save simulation** and **Export or share**. The product does not ask the member to open a model-provider account or troubleshoot Cookin's billing.

Retain the inline data-use note and existing file permission; do not add a first-send provider/content disclosure modal. Settings can show **AI access: Provided by Cookin**, allowance availability and a link to the data-use explanation. Workspace admins continue managing members, source permissions and aggregate-export approval; they cannot retrieve provider secrets or raise global budgets.

Add an authenticated, non-cacheable workspace AI-status endpoint with safe availability/reason codes and the current actor's remaining allowance. It exposes no secret value, gateway URL, provider balance or other workspace's usage. Configuration status is distinct from a recent successful provider canary; do not label an untested key as a verified live connection.

| Condition | Example English product copy |
| --- | --- |
| Ready | “AI is provided by Cookin. Describe your decision to begin.” |
| Workspace not enabled | “AI access is not enabled for this workspace yet. You can continue with manual assumptions.” |
| Actor allowance reached | “You've reached today's AI allowance. Try again at [time]. Your draft is kept in this tab.” |
| Existing active request | “A response is already running. Wait for it to finish or stop it first.” |
| Provider credit/authentication failure | “Cookin AI is temporarily unavailable. Your draft is kept in this tab.” |
| Oversized context | “This selection is too large to analyze together. Choose fewer excerpts and try again.” |
| Lost completed response | “The previous response finished but couldn't be recovered. Your inputs are kept. Generate a new response to continue.” |

Keep manual review, preview, saving and export available during AI outages. Preserve message/form/source state on every rejected or failed request. Do not show a scripted answer as though it were a successful model response.

### Operator

Use protected hosting consoles and a small administrative script for entitlements, policy changes and sanitized status. No new general admin dashboard is needed for the MVP. Alert on provider credential/credit failures, unexpected usage, unknown settlements, quota-service errors and sustained latency. Alerts include request IDs, not company excerpts or keys.

Warm-service latency objectives for the fixed fictional acceptance fixture: first progress within 2 seconds; Instant median (p50) within 6 seconds and 95th percentile (p95) within 15 seconds; Thinking median within 35 seconds and 95th percentile within 90 seconds. These are test objectives, not current measurements or guarantees. Measure enough runs to report sample count and distributions, and compare the added broker hop with a controlled direct-provider baseline. Preserve real stage updates and the existing heartbeat; do not expose raw hidden reasoning as progress.

## 10. Implementation work packages

| Package | Concrete deliverable | Verification gate |
| --- | --- | --- |
| 0. Security and compatibility baseline | Map direct model callers; triage dependency reachability; define provider/data policy and broker plan; capture current release/DB recovery point. | No unmitigated reachable critical/high issue accepted for the intended data scope. Controlled fictional QA has explicit operator scope. |
| 1. Isolated broker | Separate TypeScript package, Access service authentication, three fixed operations, fake upstream, runtime-secret interface and transparent streaming. | Alternate URLs and disallowed routes/models/headers fail before upstream dispatch; no provider credential reaches the web app. |
| 2. Durable governor | Atomic reservations, logical/attempt IDs, caps, leases, conservative unknown settlement and kill switch. | Parallel/restart/replay/boundary tests cannot bypass admission or reset quotas. |
| 3. Application integration | Managed entitlement/resolver, request ledger, bounded reads, shared model transport and sanitized errors. | No workspace model connection required; all billed paths use the broker. Legacy/manual/integration behavior remains compatible. |
| 4. Product onboarding | Managed-AI status, safe Settings, retry dispositions and preserved question/source state. | An enabled user reaches real chat without a key form or extra consent modal. |
| 5. Live canary and release | Owner provisions the new credential; execute fictional provider calls, rotation rehearsal and full product-domain acceptance. | Real chat → generation → source review → preview → modification → save/reload → export entry passes with traceable receipts. |

Indicative effort: **6–10 focused engineering days** after required account access and credential decisions, assuming the compatibility spike succeeds. Dependency remediation or vendor/data-policy blockers can extend this. Each package has a gate; dates do not replace evidence.

### Expected code touchpoints

| Path | Intended change |
| --- | --- |
| `src/backend/decisions/model-connection.ts` | Resolve managed execution policy or explicit legacy mode; managed resolution returns no provider key. |
| `src/backend/decisions/simulate-chat.ts` | Use shared transport/admission for all attempts, typed error handling and durable request identity. Preserve model-led interpretation and patch validation. |
| `src/backend/decisions/public-research.ts` | Broker search/fetch calls, explicit fetch cap and safe-query payloads; preserve evidence persistence and locators. |
| `src/backend/decisions/model-assessment.ts`, `decision-records.ts` | Separate unmanaged legacy/background execution; prevent managed background calls bypassing the new policy. |
| `src/backend/infrastructure/chat-completion-stream.ts` | Preserve streaming semantics while retaining safe provider ID/usage receipts and enforcing stream bounds. |
| New `src/backend/models/` modules | Managed policy, transport and request-ledger operations; avoid a broad backend reorganization. |
| Chat route, `src/shared/simulate-chat.ts`, `src/shared/chat-stream.ts` | Bounded input, request identity and typed recoverable errors. |
| `src/frontend/decisions/simulate-chat-client.ts`, `simulate-conversation.tsx`, workspace Settings | Stable request IDs, managed status and no required key onboarding. |
| New `gateway/` package | Worker, SQLite governor, minimal transport schemas, tests and separate lockfile/deployment root. No import of the main application's Netlify tooling. |
| New ordered SQL migration, operator tools and docs | Additive access/request metadata, scoped enablement, operational verification and actual release evidence. |

Keep `src/shared/simulation.ts` unchanged. Preserve `save-preview.ts` atomic recomputation, explicit save, evidence snapshots, seed and prior-run ownership checks. Apply only a necessary compatibility adjustment if a new managed metadata field requires it.

The checkout currently has no Git repository. Retain the clean-snapshot/fingerprint release process for the initial canary; agree on owner-controlled private source/version management before a maintained customer pilot. Do not assume GitHub deployment or CI protections already exist.

## 11. Test and evaluation plan

### Automated boundaries

Retain the current 69-test baseline and add tests for meaningful new behavior:

| Case | Required evidence |
| --- | --- |
| Authentication/tenant isolation | Unauthenticated, removed-member, foreign-workspace/source and unapproved-workspace requests make zero provider calls. |
| Broker surface | Missing/wrong/revoked Access tokens, wrong-audience/expired assertions, alternate URLs, disallowed routes/models, custom endpoints/headers and native tool payloads are rejected. |
| Secret exposure | A fake sentinel provider key never appears in web build assets, API responses, database rows, errors or captured logs. Test source/prompt injection cannot retrieve it. |
| Durable limits | Parallel requests across web instances cannot exceed reserved caps; governor restart and policy/key rotation preserve counters. |
| Duplicates | Many simultaneous identical IDs create one upstream attempt; conflicting payloads are rejected in both ledger and governor. |
| Failure accounting | Missing final usage, cancellation, process death and provider 5xx after acceptance retain conservative reservations. |
| Research/repair | Every child call is charged to the same logical turn, respects the shared deadline and cannot exceed the seven-call envelope. |
| Context bounds | Oversized/chunked bodies, over-limit server history, excessive source expansion and runaway streams stop at the intended boundary. |
| Cancellation/race | Stop and Thinking-to-Instant preserve inputs, ignore stale completion and reserve the new request separately. |
| Compatibility | Manual mode, source import before save, reference-only files, selected answer/form state, preview invalidation, exact save and existing run history continue to pass. |

Use a fake upstream for concurrency/failure tests. Real-provider tests use only approved public or fictional material and a separately approved evaluation allowance.

### Dialogue quality evaluation

Use at least 20 conversation fixtures spanning both modes, with repeat runs for the critical ambiguous cases. Include the original failure patterns: “1 million per month”; a no-launch endpoint of 60 million after six months distinct from an 80-million goal; relative percentage versus percentage points; metric versus target; partial card answers plus an attachment in one turn; user corrections; source contradictions; missing company data followed by public research; and sufficient evidence for Cookin to estimate option effects without asking the user to invent them.

Critical gates: zero fabricated source references in the accepted outputs, zero tenant/permission failures, no private-source inclusion after revocation, and no new request for a personal key. Proposed usability gate: at least 90% of fixtures progress usefully without a repeated already-answered intake question. Structural tests and synthetic forecasts do not establish predictive accuracy on real companies.

### Required browser acceptance at app.usecookin.com

1. Sign in with Google and open the approved QA workspace with no model credential in its connections.
2. Submit a free-form fictional decision and receive a real Instant reply; record model/route, prompt version, request ID, latency and positive provider usage.
3. Answer a relevant card, add a note and attach allowed fictional company records in one submission. Verify all are included once in the model context.
4. Develop the forecast in Thinking; verify visible progress, source-supported estimates, clear readiness and the Review/Preview actions.
5. Inspect citations and calculations, then open an unsaved preview.
6. Revise a target or operating fact in chat. Verify the old preview cannot be saved; view the fresh preview.
7. Save explicitly and reload. Compare the saved input/seed/result with the final preview, then append a revised version without changing the earlier run.
8. Open Export or share and inspect the aggregate/recipient preview. Actual external delivery remains a separate explicitly scoped action.
9. Test Stop, mode switch, quota exhaustion, provider credit failure and a retry; confirm useful messages and retained inputs.
10. Repeat a scoped source-research case and an authorization-revocation case. Confirm no direct provider-key path or unmetered fallback was used.

Record the product-domain release fingerprint, test account role, fictional fixture hash, actual provider/model, IDs, timings, usage, source snapshots, preview/save comparison and export scope. A log saying “request started” is insufficient proof of a valid model reply. Screenshots or accessible rendered-state records must correspond to the actual signed-in product domain.

## 12. Release, rotation and recovery

### Release sequence

1. Freeze the current Phase 3 release and its precisely scoped manual/local acceptance evidence. Preserve data/recovery evidence and complete the exposure triage for the intended pilot scope; real hosted AI acceptance remains a delivery gate.
2. Deploy the broker/governor with fake credentials and a fake upstream; prove the boundary tests before adding a billable key.
3. Add the application migration with managed access off. Check old/manual clients and saved decisions.
4. After owner approval, provision the Cookin credential, broker allowlist, tariff, caps and restricted relay credential. Confirm no real provider key is present in the Railway web environment/build.
5. Run one controlled fictional canary, including a failure/kill-switch check. Provider configuration and receipt evidence must be visible to the operator.
6. Enable only the QA workspace in both policy layers. Execute the full browser checklist on the deployed fingerprint.
7. Expand to a small named pilot only after its data policy, budget and acceptance evidence are approved. Keep anonymous samples guided.

New managed requests require the updated client request-ID contract. Retain old-client compatibility for manual and explicit legacy mode. Reject a stale managed client before billing with a clear update action and preserved text in its current tab; do not force a reload that silently loses an unsaved conversation.

### Routine rotation

Provision a new Cookin provider credential, validate it with one approved synthetic canary, switch the broker secret/version, drain existing bounded requests and revoke the old provider credential. Never rotate the existing Cookin auth/encryption keys as part of this operation. Rotate Access service credentials separately with a brief, explicit overlap; both versions share the same governor and budgets. Revoke suspected leaked credentials immediately rather than allowing an overlap.

### Suspected exposure or unexpected spend

Disable new admission at the broker first, preserve sanitized receipts, revoke the affected relay/provider credential as appropriate, inspect provider billing and operator access, then re-enable only after a fresh canary. If the provider key itself is exposed, broker quotas cannot constrain an attacker calling the provider directly; provider-side revocation is required. Source content and full prompts do not belong in incident notifications.

### Rollback

Turn managed access off and stop new broker calls. Keep uncertain reservations recorded, preserve all decisions/evidence/runs and leave the manual simulator available. Roll back application code if needed; additive tables can remain unused. Revoke an unsafe credential rather than moving it back into the web application. Restore AI only after the cause and the acceptance gap are resolved.

## 13. Approval decisions and delivery boundary

Recommended defaults for review:

| Decision | Proposal |
| --- | --- |
| Initial provider | DeepSeek for controlled fictional/public acceptance, preserving current mode behavior; real confidential data waits for its separate policy/security gate. |
| Credential owner | Cookin-owned account/allocation and a new dedicated key. The existing local personal key is excluded. |
| Hosting | Worker broker plus one durable governor per environment; existing Railway web/PostgreSQL remain. |
| Access | Operator-approved workspaces; verified members log in and use managed AI without key setup. |
| Cost envelope | Review the proposed caps and initial funding before activating billing. |
| First milestone | Real model chat-to-save acceptance on the product domain, including export entry; source-monitoring expansion follows. |

Approving the development plan authorizes implementation within that scope. Actual credential provisioning, funding and potentially billable hosting activation need the owner's explicit approval at the relevant step. The plan does not authorize copying a personal key, enabling uncontrolled public inference, promising zero provider retention, publishing charts, or treating a manual-only test as full AI acceptance.

The release is complete when an eligible user can sign in and finish the real AI workflow, with the credential boundary and admission controls verified. Update the README with that evidence only after the gates pass.
