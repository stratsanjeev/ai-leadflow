# AI LeadFlow | Phase 7 serverless feasibility

**Decision — conditional go for a small, best-effort pilot.** The laptop can be off. A hosted database can wake a short-lived copy of the existing delivery engine. The estimated incremental infrastructure bill is **₹0.00/month** within the limits below. Continuous availability, unlimited AI and unrestricted outbound messaging cannot be promised at ₹0. If those are mandatory, the proposal fails that requirement.

Planning only. Based on checkpoint `feaada9`, the existing local PostgreSQL verification and the linked vendor documentation. No cloud benchmarks, live Supabase checks, provider sends or deployment were performed for this plan.

## 1. Recommended architecture

| Component | Responsibility | Boundary |
|---|---|---|
| Cloudflare Pages Free | Serve the React/Vite SPA and static assets at a free Pages hostname. Test deep-link fallback. | Only the public API URL, Supabase URL and publishable/anon key enter Vite. |
| Cloudflare Workers Free | Serve the authenticated Express HTTP API, public intake and bounded AI calls. | No polling loop, provider delivery or dependence on a request staying alive after the response. |
| Supabase Free | Auth, PostgreSQL, existing transactional RPCs, durable executions, attempts and audit records. | Postgres owns approval, authorization, schedule, lease, claim and retry decisions. |
| Supabase Cron → pg_net → Edge Function | Invoke one bounded delivery run each minute. Start with one configured organization and email only. | Wake-up carries no message, recipient, arbitrary tenant or job ID. The function calls the native queue engine. |

A reviewer opens a pinned draft, explicitly approves it, then separately requests immediate or scheduled delivery. The API persists the execution and returns its ID. “Immediate” means eligible for the next successful claim. Closing the browser or shutting down the computer does not cancel queued work. If the hosted project pauses, work waits until service resumes. Never use artificial traffic to defeat free-tier suspension.

## 2. API migration

`apps/api/src/app.ts` already separates `createApp` from `index.ts`. Start with an additional Workers entry using [Cloudflare's Express adapter](https://developers.cloudflare.com/workers/tutorials/deploy-an-express-app/), `nodejs_compat`, a pinned tested compatibility date supporting [server-side HTTP](https://developers.cloudflare.com/workers/runtime-apis/nodejs/http/) and `httpServerHandler`. Keep the Node entry for local development. Bundle the shared workspace package first. Exclude test scripts, pg tooling and the standalone worker.

| Existing routes | Adaptation and verification |
|---|---|
| Health, auth, orgs, members | Reuse Express 4, jose, RBAC and Zod. Keep issuer, audience, expiry and algorithm checks. Current middleware pins HS256. Confirm actual Supabase signing mode before enabling access. For asymmetric projects implement verified JWKS and algorithm allowlisting separately. Keep 0015 invitation RPC and disabled invitation UI. |
| Leads, notes, activity, public intake | Keep tenant predicates, revision checks, conditional writes, 100 KB JSON cap and nondisclosing intake replies. Bound result bytes as well as row count. Detail fetches up to 50 notes and 50 activities. Measure worst cases. |
| AI qualification, generation and regeneration | Reuse HTTPS provider and validation. Preserve the five-minute qualification claim, revision and stale-result fencing. Never auto-approve. Bound input, output and total request time. |
| Approvals and automations | Keep versioned mutations, explicit queue submission, cancellation, restricted retry, reconciliation and history. Never call a delivery provider from these routes. |
| Analytics, workflow lists, statistics | Keep aggregation in SQL, require 0015 organization IDs and keep browser checks before caching. Profile large date ranges and approval lists. |

Replace process boot assumptions in `config/env.ts`, `db/supabase.ts`, `middleware/auth.ts` and AI config with validated runtime bindings. Never cache user headers, JWTs or request-specific clients globally. Use exact production CORS origins, no shared caching for authenticated responses and no privileged preview secrets. Test Express body parsing, preflight, trusted client IP handling and error serialization. `middleware/rateLimit.ts` uses an isolate-local Map. Use [edge rate limits](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) for approximate abuse control and atomic PostgreSQL counters for strict organization/user AI budgets and public ingestion limits.

**CPU gate.** Measure cold start and p50/p95/p99 CPU, response bytes, peak memory, fetch count and total latency per route at realistic maximum payloads. Target p95 below 5 ms and p99 below 8 ms CPU with no limit errors. These are engineering targets. Network wait is excluded, but JWT, Express, hashing, JSON and Zod consume CPU. Bound payloads first. If a handler still exceeds budget, move only that handler to a protected Supabase Edge endpoint with identical authorization and contracts, or reject the Workers Free design. Never remove validation to fit.

## 3. Native worker adaptation

Reuse `apps/api/src/services/queueWorker.ts::processNext` and `delivery.ts`. Create a small Deno-compatible entry and shared runtime-neutral module with pinned dependencies, explicit imports and injected environment, fetch and Supabase client. Verify Zod, UUIDs, AbortSignal and elapsed-time behavior in the target runtime. Leave `worker.ts` and its signal handlers, two default slots and 2-second polling loop on Node only.

1. Authenticate the scheduler before creating a privileged client. Validate configured organization, provider credentials and enabled channels. Preserve the startup organization check. Resolve tenant identity only from server configuration. A single shared sender must never process arbitrary tenants.
2. Use a unique invocation ID. Initially run **one** `processNext` and await completion before replying. No detached work, infinite loops, sleep-based retries or direct queue updates. Use a short database-backed, token-fenced per-tenant run lease if strict single-run concurrency is required. Include it before enabling overlapping invocations. SKIP LOCKED alone permits different jobs to run concurrently.
3. `claim_delivery` recovers up to eight expired leases and atomically claims one eligible row with `FOR UPDATE SKIP LOCKED`. Keep the 90-second lease and token. `begin_delivery` revalidates and records send intent, refreshing the lease. Charge the entire RPC round trip against the five-second authorization window. Check tenant, channel, recipient-bound fingerprint, key and remaining validity immediately before fetch. No extra I/O between authorization and submission.
4. Preserve the current 15-second bounds for claim, begin, provider and finish. Four serial waits can consume 60 seconds plus overhead. Use a 75-second run budget with a separate finish reserve. Refuse to begin without enough remaining time. Avoid aborting a started submission as a routine scheduling technique. Measure actual CPU and clock precision. Short authorization windows can produce blocked sends under latency.
5. Call `finish_delivery` with the claim token and normalized outcome. Keep provider references and redacted error codes. If the provider may have accepted but the result cannot be committed, let lease recovery quarantine the attempt. Never call the provider again just because the function or scheduler timed out.

## 4. Database and scheduler

**Keep migrations 0001–0015 in order and unchanged.** 0001–0006 establish tenant data, RLS and approval primitives. Keep historical 0007–0008 for dependency order without activating legacy integrations. 0009–0010 provide native delivery and hardening. 0011–0013 protect qualification, public intake and membership. 0014 locks review versions and 0015 protects invitations and response identity. Prior local PostgreSQL 17 checks support reuse. They do not verify hosted owners, schemas, Auth permissions or PostgREST signatures.

Use the existing Supabase JS HTTPS/PostgREST path. Privileged RPCs retain atomicity in a single transaction. Separate REST calls cannot share row locks. Never hold an open database transaction across a provider fetch. The runtime does not require a persistent pg connection. Reserve direct PostgreSQL for controlled migration and verification. If later necessary, use the [Supavisor transaction pooler](https://supabase.com/docs/guides/database/connecting-to-postgres) with TLS, short connections and prepared statements disabled. Do not carry a socket across Worker requests.

**Future setup only.** Verify pgcrypto, pg_cron, pg_net and Vault availability and permissions. Use a separately reviewed additive migration for private scheduler helpers, admission counters and any run lease. Install the environment-specific schedule disabled until verification. Never put keys in SQL files. Restrict helper execution and schema creation, pin search paths and confirm browser-role denials. Refresh the PostgREST schema cache after upgrades.

- Schedule one UTC minute tick using [Supabase Cron](https://supabase.com/docs/guides/cron). Start with unconditional ticks for the pilot or skip idle calls via an indexed, tenant-scoped check for **both due pending rows and expired running leases**. Include periodic unconditional recovery. Store absolute due times and the original zone. Keep retries in SQL.
- Follow the [scheduler guidance](https://supabase.com/docs/guides/functions/schedule-functions). Prefer a dedicated, revocable invocation secret in Vault and Edge secrets, independent of the service key. For custom authentication, verify a timestamped signed wake-up with replay protection before dispatch. If gateway JWT verification is disabled, require this application check on every request. Never accept an anon key alone. Limit access to Vault, Cron and pg_net tables because outbound headers are visible while queued.
- [pg_net](https://supabase.com/docs/guides/database/extensions/pg_net) starts asynchronously after commit. Its default 2-second HTTP timeout is too short. Set an explicit tested timeout above the bounded run, e.g. 90 seconds. A request ID confirms enqueue only. Correlate it with response status, Edge run ID and database completion. Network requests are disposable wake-ups. PostgreSQL execution rows remain authoritative. Track cron failures, overdue jobs, expired leases, quarantines and last successful run. Retain minimal scheduler telemetry, independently of execution history.

## 5. Free-tier capacity and costs

These are planning calculations for a 31-day month, not measured throughput. Recheck the linked quotas before approval and include all other projects sharing allowances.

| Resource | Published free limits and pilot implications |
|---|---|
| [Pages](https://developers.cloudflare.com/pages/platform/limits/) | 500 builds/month, 20,000 files, 25 MiB/file. Keep static traffic on Pages. Do not add duplicate Pages Functions. |
| [Workers](https://developers.cloudflare.com/workers/platform/limits/) | 100,000 requests/day, 10 ms CPU per HTTP request, 128 MB per isolate, 50 subrequests and six simultaneous outgoing connections per request. Check the current 64 MiB uncompressed bundle and 1-second startup constraints. Count preflights, retries and abuse. |
| [Supabase Free](https://supabase.com/pricing) | Two active free projects, 500 MB database, shared CPU and 500 MB RAM, 50,000 monthly active users, 5 GB egress plus a separate 5 GB cached allowance. Do not combine these pools for API traffic. Inactive projects may pause after one week. Cron is no uptime guarantee. |
| [Edge invocations](https://supabase.com/docs/guides/platform/manage-your-usage/edge-function-invocations) and [runtime limits](https://supabase.com/docs/guides/functions/limits) | 500,000/month, 256 MB memory, 2 seconds CPU per worker, 150 seconds Free wall time and 150 seconds idle timeout. Worker lifetime may cover multiple requests. Bundle limit 20 MB locally or 5 MB server-side. Avoid large imports and unbounded response buffering. |
| Cron | One tick/minute = 1,440/day = 44,640/month, 8.93% of Edge allowance if every tick invokes once. Five-minute ticks = 8,928/month with worse latency. Ten separate minute schedules = 446,400/month. Twelve exceed quota. Prefer one dispatcher with bounded, isolated tenant selection if expanding. Supabase recommends at most eight concurrent Cron jobs and ten minutes per job. |

**Capacity model**

- One claim per successful minute gives a ceiling of 60 attempts/hour and 44,640/month, including retries and invalidated work. A 30-job burst takes about 30 ticks to drain. With light load, nominal pickup delay is 0–60 seconds plus startup and I/O. A 75-second run can skip a tick. Outages have no fixed upper delay. Start at **≤50 email submissions/day** and monitor oldest due age. That is 1,550/month if each succeeds once.
- Five active automation tabs at 12 reads/minute each (15-second detail, two 20-second reads, two 60-second reads in the current UI) × 480 minutes = 28,800 reads/day. Across 22 working days that is 633,600 reads. At an assumed 10 KB of uncached Supabase output per read, that is **6.34 GB**, already over budget before other traffic. Test a 60-second foreground interval for five reads/minute, pause hidden tabs and invalidate on writes. Same model gives 264,000 reads or **2.64 GB**. Measure all membership, auth, RPC and retry bytes in the dashboard.
- At an assumed 10 KB incremental storage per completed execution including indexes and audit history, 1,550/month adds about 15.5 MB/month. Even 1 KB per retained minute-tick log adds 44.6 MB/month. Measure actual table and index growth, prune permitted scheduler logs, alert at 70% and stop new nonessential intake before exhaustion. Never discard unresolved attempts or required audit evidence.

## 6. AI, email, WhatsApp and Auth

| Integration | Feasibility at ₹0 |
|---|---|
| AI | `services/ai/openaiCompatProvider.ts` uses HTTPS Chat Completions. Its current hosted default has no assumed free budget. Disable paid credentials. Test [Workers AI compatibility](https://developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/) using the account-specific base ending in `/ai/v1`, a scoped token and a supported model. [Free allocation](https://developers.cloudflare.com/workers-ai/platform/pricing/) is 10,000 neurons/day. Illustratively, `@cf/meta/llama-3.1-8b-instruct-fp8-fast` at 2,000 input and 500 output tokens costs 2,000 × 4,119/1M + 500 × 34,868/1M = 25.672 neurons. At half allowance, at most 194 such calls or 97 two-call leads/day before retries. Validate output quality, JSON, data handling and current availability. Existing 30-second timeout with two retries can approach 90 seconds plus backoff against a 120-second browser write timeout. Start with one bounded attempt. On quota or validation failure, preserve the lead and require explicit retry. |
| Email | The Resend adapter uses HTTPS and the stable delivery key. [Free transactional quota](https://resend.com/docs/knowledge-base/resend-sending-limits) is 100/day and 3,000/month across recipients and other use. Reserve room for Auth and retries. [The testing domain](https://resend.com/docs/knowledge-base/403-error-resend-dev-domain) only reaches the account owner's address. External email requires an already-controlled verified domain and permitted usage. No purchased domain or marketing allowance is assumed. |
| WhatsApp | Current Meta Graph adapter sends plain text. No demonstrated customer-service-window or template eligibility check. [Meta pricing](https://business.whatsapp.com/products/platform-pricing) distinguishes free service replies and chargeable messages. Keep WhatsApp disabled at enqueue and execution under ₹0 until consent, verified inbound timing, template rules and no-charge eligibility are enforceable. Do not assume proactive lead follow-ups are free. |
| Supabase Auth | [Default SMTP](https://supabase.com/docs/guides/auth/auth-smtp) is restricted to project team addresses. External registration, confirmation and reset flows need suitable custom SMTP or an approved alternative. Count those emails against any shared allowance. |

**Exact estimated monthly infrastructure cost** — Pages ₹0 + Workers Free ₹0 + Supabase Free database/Auth/Cron/Edge ₹0 = **₹0.00/month**. Conditional total including AI and messaging is ₹0.00 only with the restrictions above, free hostnames, no new domain purchase, no paid plan or provider fallback and unused free allowance. If no verified domain is available, the ₹0 result covers a restricted pilot without general external email. Disable unsupported channels before accepting jobs. If a cap is reached, defer safe work or stop intake and notify the operator. Never auto-upgrade.

## 7. Security and reliability acceptance criteria

- **Human control.** Generation and regeneration create pending drafts. Keep the pinned review, exact version on approve/edit/reject, explicit queue action, approval expiry and revocation, actor and role checks, linked tenant/lead/message identity, content hash and recipient/channel fingerprint. Never resolve a conflict by substituting a newer version. A submission already authorized may be irreversible.
- **Delivery semantics.** Duplicated wake-ups are expected. Keep database uniqueness, provider idempotency where supported and token-fenced finalization. Existing SQL automatically retries eligible transient failures below attempt three with roughly 30/60 seconds plus jitter and provider delay. Eligible manual retries stop at five total attempts. Minute ticks round delays upward. Configuration and permanent failures require their existing controls. Ambiguous send, timeout or post-send crash goes to uncertain reconciliation with evidence, never an automatic resend. Acceptance is not delivery. **No exactly-once guarantee.**
- **Secrets and isolation.** Keep API and sending credentials separate. Use platform secrets, TLS, approved provider hosts and scoped tokens. Treat Supabase service access as RLS-bypassing. Verify membership on every tenant request. No provider payloads, authorization headers, tokens or lead content in logs. Do not send data to a new AI provider before privacy review.
- **Operations.** Alert on repeated failed ticks, oldest overdue work above five minutes, uncertain outcomes, blocked authorizations and quota pressure. Maintain a tested encrypted backup and restore procedure. A monitor inside a paused project cannot report its own outage. No independent availability guarantee is included.

## 8. Alternatives

| Option | Computer off | Trade-off |
|---|---|---|
| Pages + Workers + Supabase Cron/Edge | Yes, while services and quotas are available | ₹0 conditional pilot. Bounded ticks and runtime adaptation. |
| [Render Free web service](https://render.com/docs/free) + same Supabase scheduler | Yes, with API cold starts | Less Express adaptation. Sleeps after 15 idle minutes, wake-up takes about a minute, 750 shared instance-hours/month. The UI's 20-second read timeout can fail first. Free web service sleep makes an embedded poller unreliable. No free persistent background worker. [Render Cron](https://render.com/docs/cronjobs) has a US$1/month minimum per job. |
| Existing Node API + standalone worker | No on the user's switched-off PC | Minimal change, default two polling slots and near-two-second idle pickup. Works remotely only with an already available always-on host or a paid service. No such free host is assumed. |

Prefer the proposed design if the CPU gate passes. Render Free is a fallback for the API only. Retain the Node worker for local tests and controlled recovery with only one active scheduling arrangement.

## 9. Implementation order after approval

1. **Establish the budget.** Confirm project activity policy, free allowances, sender domain, permitted channels and signing mode. Agree on tolerated delivery delay. Disable paid paths.
2. **Prove API compatibility locally.** Add Worker entry/config and binding validation. Build shared and web packages. Exercise all eight route groups, malformed requests, JWT, cross-tenant failures and existing contracts. Profile worst cases before selecting the final host.
3. **Extract the delivery runner.** Share one tested `processNext` implementation between Node and Edge. Add deadline checks, admission limits and scheduler authentication. Use simulated transports only.
4. **Prepare isolated database tests.** Replay 0001–0015 and a populated upgrade. Verify service-only grants, RLS, invite locking, stale reviews, approval expiry, competing claims, old tokens, duplicate ticks, recovery without pending work, provider delays and crash after submission. Test scheduler helpers and rollback separately.
5. **Validate in approved staging.** Only after separate authorization, use noncustomer fixtures and no live sends. Measure startup, CPU, memory, egress, storage and scheduler lag. Validate provider-disabled states, forged wake-ups, lost responses, quota exhaustion, login redirects and browser-off processing.
6. **Review before release.** Require measured headroom, no cross-tenant data, no stale execution and preserved reconciliation history. A later cutover must drain the Node worker before enabling Cron. Roll back by disabling Cron, allowing in-flight leases to settle and reconciling ambiguous submissions before restarting Node. Never reset sending rows to pending.

**Stop point:** planning complete. No implementation or deployment authorized by this document.

## Phase 7.2 — Cloudflare API implementation and local validation

**Decision: local adaptation works. Free-tier production readiness is unproven.** One supported workload consistently exceeded 10 ms in local process measurements. No hosted test or deployment was performed. This section supersedes the earlier proposed API entry and profiling steps only.

### Configuration and security

- `apps/api/cloudflare/index.ts` uses the existing `createApp`, production environment validator and the [Cloudflare Node HTTP bridge](https://developers.cloudflare.com/workers/tutorials/deploy-an-express-app/). Port 3000 is the adapter's internal listener. The Node entry, standalone queue worker, database migrations and frontend are unchanged.
- `apps/api/wrangler.jsonc` targets compatibility date 2025-10-01, enables Node compatibility and [process.env population](https://developers.cloudflare.com/workers/runtime-apis/nodejs/process/), and uses a prebuilt ESM entry with no second bundling pass. Public workers.dev and preview URLs are disabled. No routes or cloud account are configured. The esbuild adapter supplies nonterminal debug behavior and Node default exports for Express's CommonJS dependencies. The measured final artifact was 1,285,673 bytes. esbuild 0.28.2 was already installed and is now a direct build dependency.
- Set SUPABASE_URL to the exact HTTPS project origin and CORS_ORIGIN to a comma-separated list of exact HTTPS browser origins without trailing slashes. Supply SUPABASE_JWT_SECRET and SUPABASE_SERVICE_ROLE_KEY only as server secrets. Use production mode. App validation is forced to production in the Worker entry. Confirm actual signing mode before connecting any project. Current auth requires HS256, the project issuer, authenticated audience, valid expiry and subject. An asymmetric project needs an independently reviewed verifier. Never ship server credentials to Pages.
- No AI key was present during testing. If later enabled, keep AI_API_KEY secret and pin AI_BASE_URL to an approved HTTPS provider. Preserve the existing AI limits and add cost enforcement before live use. Keep delivery keys out of this API. Local .dev.vars files and .wrangler state are ignored.
- Only the Cloudflare entry trusts a valid CF-Connecting-IP from its controlled ingress. The Node API keeps Express socket-IP behavior. Do not expose the adapter behind a proxy that permits clients to set this header. Verify platform behavior including same-zone subrequests. The existing Map remains per isolate. It cannot enforce a global quota.
- The approval page now requests the exact filtered count with the page, narrows row projections, and fetches scoped leads and messages concurrently. An out-of-range PostgREST 416/PGRST103 uses a separate scoped count for the empty-page contract. Authorization, hashes, message links, version checks and delivery RPCs remain unchanged.

### Measured API performance

Windows, Node 26, Miniflare 4.20260730.0 with local workerd, PostgreSQL 17 and PostgREST 13.0.8. The dedicated workerd process's OS user + kernel CPU was sampled around three batches of 32 sequential requests following four warmups per route. CPU per request = total process CPU delta / 96. CPU excludes waiting and separate Node, database and PostgREST processes. It includes runtime and local proxy overhead. It cannot resolve individual invocation CPU, hosted billing or CPU percentiles. Wall p50/p95 measure complete requests, including database and loopback waits. No wall value below is a CPU estimate.

| Successful route or operation | Mean CPU ms | Batch mean range ms | Wall p50 / p95 ms | Upstream requests |
|---|---:|---:|---:|---:|
| Authenticated identity | 3.58 | 2.93–4.39 | 5.39 / 9.25 | 0 |
| Leads, 15 | 6.84 | 5.86–7.81 | 34.22 / 49.21 | 3 |
| Leads, 100 | 7.65 | 6.35–8.79 | 34.66 / 51.07 | 3 |
| Lead details, light fixture | 7.16 | 5.86–7.81 | 48.57 / 58.33 | 5 |
| Analytics overview | 5.70 | 4.39–7.32 | 33.30 / 39.12 | 2 |
| Approvals, 15, before change | 10.25 | 9.28–10.74 | 66.45 / 88.74 | 5 |
| Approvals, 15, after change | 9.77 | 7.81–10.74 | 48.84 / 62.54 | 4 |
| Approvals, 100 short messages | 9.11 | 8.30–9.77 | 49.68 / 66.95 | 4 |
| Approvals, 15 × 5,000 characters | 7.98 | 6.84–9.28 | 49.29 / 62.69 | 4 |
| Approvals, 100 × 5,000 characters | **14.16** | **11.72–15.63** | 68.19 / 95.46 | 4 |
| Approval detail after change | 8.79 | 6.35–11.72 | 43.77 / 55.95 | 5 |
| Approve a distinct pending draft | 7.65 | 6.84–8.79 | 49.90 / 55.08 | 3 |
| Workflows | 4.07 | 2.93–4.88 | 31.98 / 36.32 | 2 |
| Execution list | 5.37 | 5.37–5.37 | 33.07 / 37.01 | 2 |
| Execution detail | 8.14 | 7.81–8.79 | 66.32 / 69.57 | 4 |

The change removed one upstream request and reduced median approval-list latency by about 27%. CPU variation was substantial. The small mean CPU reduction alone is inconclusive. The 15-row short-message page crossed 10 ms in two batches and review detail in one. All three maximum-body 100-row batches crossed it. The local result cannot certify that any individual hosted request would be accepted or rejected. Do not silently truncate messages, reduce the supported page size or drop validation. Keep the UI on small pages. If hosted profiles confirm the large-response cost, review a versioned summary contract with full detail on demand, or isolate the expensive route behind an equivalent secured runtime before release.

### Verification and reproduction

- **53 local HTTP checks** on the final changed route build. Real Express, synthetic signed JWTs, Supabase JS, local PostgREST and a private copy of the stopped 7.1 PostgreSQL fixture. The harness maps only the synthetic origin to loopback and denies other outbound calls. No migration was applied. The copied server was stopped after testing.
- Verified valid, missing, wrong signature, wrong issuer, wrong audience and expired credentials, CORS, isolated client-IP throttling, membership, cross-tenant denials, invalid JSON, oversized bodies, missing resources, validation, redacted upstream failure and shared response schemas. Verified version rotation, stale rejection and approval conflicts after an edit, role checks, changed recipient and channel, pending enqueue denial and replay identity. Only an unauthenticated AI route and invalid public intake requests were used. No live AI, provider, Auth or message traffic.
- **144/144 backend tests** passed across seven Vitest files. API typecheck and Node build passed. Worker entry typecheck and esbuild passed. Targeted ESLint returned zero errors and seven existing explicit-any warnings in approvals.ts. Git diff whitespace check passed.
- Run from repository root after the shared package has been built. The Windows-only lab expects the 7.1 tools directory with Miniflare and pgr13, one dedicated workerd process, a disposable copy of the existing fixture with poc71_local_only marker, PGHOST=127.0.0.1, PGPORT=55774, PGDATABASE=leadflow_queue_test, private PGUSER and PGPASSWORD, and an unused local port 55775. Set $toolsDirectory to the absolute path of the isolated tools directory. The harness rotates the fixture gateway password and inserts synthetic rows. Never run against a persistent database.

```powershell
npm.cmd run build:cloudflare -w apps/api
Set-Location apps/api
node cloudflare/check.mjs "$toolsDirectory" --bench
node cloudflare/check.mjs "$toolsDirectory" --bench --reviews
node cloudflare/check.mjs "$toolsDirectory" --bench --large
Set-Location ../..
npm.cmd run test:integration -w apps/api
npm.cmd run typecheck -w apps/api
npm.cmd run build -w apps/api
node_modules/.bin/eslint.cmd apps/api/cloudflare apps/api/src/services/approvals.ts apps/api/src/middleware/rateLimit.ts
```

The first benchmark established the baseline. Only review-related profiles and the added large-message stress cases ran after the targeted change. The isolated tooling is external to application dependencies.

### Release gate

[Cloudflare Free limits](https://developers.cloudflare.com/workers/platform/limits/) include 10 ms CPU per HTTP request, 100,000 daily requests, 128 MB per isolate, 50 subrequests and six simultaneous outgoing connections per invocation. The largest observed upstream count was five on tested success paths. No account-level allowance was consumed. With separate approval, verify Wrangler packaging and secrets, signed requests through real ingress, managed Supabase access and PostgREST schema cache, preflight behavior, cold starts, concurrent traffic, worst-case response sizes, memory and [hosted CPU and wall-time percentiles](https://developers.cloudflare.com/workers/observability/metrics-and-analytics/). Keep the earlier p99 CPU target below 8 ms with no limit errors. Local averages do not meet that evidence requirement. Do not enable production until the heavy response path and global abuse controls are addressed.

## Phase 7.2.1–7.6 implementation update

This section supersedes earlier sizing and migration recommendations. Use versions 0016–0019 after 0015. Approval summaries cap at 20 rows and 64 KiB. Full review is a separate scoped database snapshot. Polling on the dashboard, detail and automation views is reduced. Cloudflare retains the Express adapter. Public intake adds shared PostgreSQL limits. The dispatch bundle reuses the native queue worker and server-only provider adapters. Scheduler installation is opt-in and initially disabled.

See PHASE_7_FINAL_REPORT.md for updated local CPU and test evidence, AUTOMATION.md for failure semantics, DEPLOYMENT.md for commands and PRODUCTION_READINESS.md for cost assumptions and hosted gates. No hosted rollout has occurred.
