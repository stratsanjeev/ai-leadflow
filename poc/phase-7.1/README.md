# AI LeadFlow • Phase 7.1 compatibility proof

**Conditional go for a small staged pilot.** Local execution worked with the real Express routes, Supabase JS, PostgREST, PostgreSQL queue and native processing logic. The production hosting budget remains unproven. This experiment has no deployment configuration. It cannot deliver real messages.

## Scope and evidence

- **HTTP.** Miniflare 4.20260730.0 ran the bundled Express 4 app in workerd. A dedicated entry uses the [Cloudflare HTTP bridge](https://developers.cloudflare.com/workers/tutorials/deploy-an-express-app/) with Node compatibility and local synthetic bindings. Health, missing and signed JWT, RBAC, approval, enqueue, replay, revocation and retry paths ran through Express. The harness restricts upstream HTTP to local PostgREST. It strips the Supabase gateway prefix. No hosted gateway or Auth service was used.
- **Edge.** Deno 2.9.10 ran a local HTTP handler bundled from the existing processNext and providers implementations. Network permission was restricted to two loopback ports. Every authorized request calls processNext at most once. No permanent process loop, polling timer or HTTP background task is needed in the handler. The Node harness sent wake-ups in place of Cron. Deno is a compatibility test, not the hosted Supabase Edge runtime.
- **Data.** Disposable PostgreSQL 17 ran unchanged migrations 0001–0015, simulated Supabase roles and a minimal auth.users table. PostgREST 13.0.8 executed real service-role RPCs. Synthetic users and pending drafts were seeded locally. A test actor explicitly submitted the review version through the authenticated approval endpoint. The delivery transport was an in-memory test double throughout.
- **Build.** esbuild produced 1,283,526 bytes for the workerd test bundle and 293,925 bytes for the Deno test bundle before final source formatting. These are local bundle sizes, not deployment sizes or CPU measurements.

## Execution proof

The final harness run exited 0. The harness uses assertions across these scenarios, not a Vitest test count.

| Scenario | Observed result |
|---|---|
| Missing scheduler credential and authenticated idle wake | 403 and no claimed job, respectively |
| Unapproved enqueue, stale approval, sales actor and nonmember enqueue | 409, 409, 403 and 403 |
| Approved enqueue and identical replay | 202 then 200 with the same ID |
| Two concurrent wake-ups for one job | One processed job, one simulated submission, one success history entry |
| Revocation after claim, before begin_delivery | Authorization returned no payload and delivery was cancelled |
| Abandoned pre-send lease | Forced expiry, delayed retry, one successful simulated submission, stale token refused |
| Simulated acceptance followed by missing finish RPC | Forced lease expiry produced uncertain. Manual retry returned 409. No repeat submission |
| Transport did not respond | Real adapter abort fired in 15,095 ms including local RPC overhead. Uncertain, no retry |
| Simulated 429 | Backoff persisted. Advancing due time allowed success |
| Lead email changed after approval | Failed before transport. No submission |

A separate SQL read for the final fixture organization found **7 execution rows** across 3 successes, 2 uncertain, 1 cancelled and 1 failed. Six simulated provider calls occurred across the seven jobs. Lease expiry and retry due times were advanced in test data. This simulates crash boundaries without waiting 90 seconds or killing production processes. The lost-result test suppresses finalization after the simulated acknowledgement. It does not model every network failure.

**History caveat.** The cancelled row showed one counted claim and zero attempt-array entries. The invalid-recipient row showed zero counted attempts and one validation entry. Reconcile these semantics with the audit requirements before release. Do not infer sends from attempt counts alone.

## Safety and required adaptations

1. **API.** Keep createApp and the Node entry. Add a real Workers build entry with validated environment bindings. In this esbuild setup, the debug dependency requested unavailable node:tty and CommonJS modules expected default Node exports. The local build supplies a nonterminal isatty and adapts require using createRequire/default exports. Validate official Wrangler bundling before retaining either workaround. No route rewrite was necessary for the tested paths. Exclude Node-only startup, pg test tooling and worker signal handling. Check CORS, client IP, production JWT signing mode, remaining routes, maximum payloads and persistent rate limits. A per-isolate Map cannot enforce global budgets.
2. **Queue.** Keep queue_delivery, claim_delivery, begin_delivery and finish_delivery on the server. Preserve 0010 SKIP LOCKED, token fencing, 90-second leases, the five-second authorization window and identity/hash guards. Continue version-locked human decisions from 0014 and the 0015 tenant contracts. Never auto-approve, reset sending rows, or replay uncertain delivery. The engine reduces duplicates and cannot promise exactly-once external delivery.
3. **Bounded execution.** One job per invocation. The existing claim, begin, provider and finish waits each have a 15-second limit. The proof adds a 75-second database-request budget. This is cooperative cancellation, not a hard process deadline. Before production, reserve finish time, pass a combined remaining-budget signal through transport and cap response size. When time is insufficient, stop before beginning authorization. Once send intent exists, treat missing evidence as uncertain. Keep automatic retry below three attempts for known transient failures and the existing five-attempt ceiling for eligible manual retries.
4. **Scheduler.** Replace all test paths and credentials with one authenticated wake-up handler, verified per-tenant provider bindings and startup checks. Never deploy this fault-injection harness. Use a private signed, expiring wake-up with replay prevention. Restrict Vault and pg_net queue visibility. Set an explicit tested HTTP timeout, e.g. 90 seconds, above the run budget. Cron success only means the trigger ran. Monitor completion, overdue jobs and quarantine. Ensure ticks recover expired running jobs even with no pending work. Distinct jobs may run concurrently, so add a token-fenced tenant admission limit before enabling overlapping runs.
5. **Channels.** No live AI, email, WhatsApp or hosted Auth tests ran. Disable chargeable channels and paid fallback. Verify domain, consent, customer-service-window and template requirements independently. Preserve separate API and provider credentials and never put privileged keys in Pages.

## Free-tier feasibility

| Platform | Published limit and pilot implication |
|---|---|
| [Workers Free](https://developers.cloudflare.com/workers/platform/limits/) | 100,000 requests/day, 10 ms CPU/request, 128 MB/isolate, 50 subrequests, six simultaneous outgoing connections, 1-second startup and 64 MiB uncompressed size. I/O wait is separate from CPU. Express, JWT, JSON, Zod and hashing need real measurements. Target p99 below 8 ms and no limit failures. Local wall time cannot certify this. |
| [Edge Functions](https://supabase.com/docs/guides/functions/limits) | 256 MB, 2 seconds CPU per worker, 150 seconds Free wall time and idle timeout. Local CLI bundle limit 20 MB, server-side bundle limit 5 MB. Runtime lifetime can span requests. |
| [Cron](https://supabase.com/docs/guides/cron) and [invocations](https://supabase.com/docs/guides/platform/manage-your-usage/edge-function-invocations) | Recommended maximum eight simultaneous Cron jobs, ten minutes each. One minute tick consumes 44,640 of 500,000 monthly invocations in 31 days, or 8.93%, if invoked every tick. One claim per tick gives at most 60 attempts/hour, fewer under failures, slow jobs or admission limits. Five-minute ticks use 8,928/month. [Scheduler credential precautions](https://supabase.com/docs/guides/functions/schedule-functions) apply even when using Vault. |
| [Supabase Free](https://supabase.com/pricing) | 500 MB database, 5 GB uncached egress and possible inactivity pause. Five active tabs × 12 reads/min × 480 min × 22 days × 10 KB assumed Supabase output ≈ 6.34 GB. Reducing to five reads/min yields 2.64 GB plus auth, retries and other traffic. Measure actual egress and prune scheduler telemetry separately from execution history. |

Estimated incremental infrastructure cost **₹0/month** only inside free quotas with no charged provider use or purchased domain. Start with one organization and at most 50 permitted email submissions per day, around 1,550/month before retries. Monitor against the [email allowance](https://resend.com/docs/knowledge-base/resend-sending-limits). Queue capacity is not a provider allowance. The laptop can be off once hosted, but pauses, exhausted quotas and missed ticks delay work. This local proof itself provides no ongoing automation.

## Reproduction and next decision

The proof lives in poc/phase-7.1. Use only a new, disposable, loopback-only Windows test cluster. Never point the harness at an existing customer or developer database. The test creates synthetic records and rotates the disposable gateway password.

- Use Node 26, the existing workspace dependencies and a built shared package. In a separate tool directory install miniflare@4.20260730.0 and @deno/win32-x64@2.9.10. Place the checksum-verified official PostgREST 13.0.8 Windows executable at pgr13/postgrest.exe there. The harness expects PostgreSQL 17 binaries in the standard Program Files directory.
- Use a new local PostgreSQL 17 instance on 127.0.0.1 port 55771 with random credentials. Recreate the existing local queue test prerequisites (anon, authenticated, service_role BYPASSRLS, auth.users with UUID id and email, auth.uid stub) and apply 0001–0015 in order inside the disposable instance. Use database leadflow_queue_test. For the harness only, create a LOGIN NOINHERIT role poc_gateway with membership in those three roles and a marker table public.poc71_local_only(id int primary key) inaccessible to browser and service roles. No production migration is required.
- Set PGHOST, PGPORT, PGDATABASE, PGUSER and PGPASSWORD only in the test process. Leave ports 55772 and 55773 free. From the repository root run `node poc/phase-7.1/check.mjs <absolute-isolated-tool-directory>`. Stop the test cluster afterwards. The executed cluster was stopped and its temporary password file removed.

**Recommended order after approval:** validate Wrangler and full route parity, measure CPU and egress, test the bounded handler with the actual Supabase Edge runtime and authenticated scheduler, exercise overlap and recovery under resource pressure, then review a noncustomer staging pilot. No production cutover or always-on claim is warranted.
