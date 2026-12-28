# AI LeadFlow — Phase 7 final review

**PASS WITH WARNINGS** for the local candidate. **Production NOT READY.** No deployment. Local implementation is ready for code review. Hosted validation requires approval, an isolated target and compatible authentication. No Phase 8 work.

|Stage|Status|Evidence and boundary|
|---|---|---|
|7.2.1 CPU optimization|Complete with warnings|Smaller summaries and one review snapshot. Lower means, incomplete tail headroom.|
|7.3 Native automation|Complete with warnings|Local Deno, PostgreSQL and PostgREST passed. Actual Cron, Vault, gateway and provider behavior unverified.|
|7.4 Deployment preparation|Complete with warnings|Builds, configuration and runbooks ready. Production domains, bindings, keys and restore rehearsal outstanding.|
|7.5 End-to-end verification|Complete with warnings|Local browser and server journeys passed separately. Auth, AI and provider simulated. Hosted tests NOT RUN.|
|7.6 Readiness review|Complete and verified|Local review completed. Release gates remain open.|

## Changes and evidence

- apps/api/src/services/approvals.ts, routes/approvals.ts, types/database.ts, packages/shared/src/schemas/ai.ts, apps/web/src/{Approvals,Detail,Dashboard,Automations}.tsx. List defaults and caps at 20, rejects oversized pages above 65,536 bytes, omits body, recipient and review version. A pinned detail and explicit review precede actions. Polling reduced to one minute on affected screens.
- supabase/migrations/0016_approval_summaries.sql and 0017_review_snapshot.sql provide scoped service views. 0018_runtime_limits.sql adds bounded intake buckets and durable replay protection. 0019_bind_delivery_version.sql closes the changed-then-restored channel gap. Matching approved hashes alone are migrated. Require maintenance window and backup.
- apps/api/src/{app,middleware/rateLimit,routes/public,services/delivery,middleware/validate}.ts, both package manifests and lockfile. Shared public intake limit of 10 per IP bucket and 60 global per minute on Workers, local map cap 4,096. Redacted error events and no-store. Updated Zod 3.25.76 to 4.6.6 for a high-severity collection validation advisory. Review strict UUID behavior on historical data before release.
- supabase/functions/{dispatch/handler.ts,dispatch/main.ts,build.mjs,dispatch.test.mjs}, supabase/config.toml and supabase/ops/dispatch.sql. Signed time-limited admissions, bounded serial processing, abort signals, original processNext, provider adapters and PostgreSQL claims. Scheduler installed disabled by design. No live installation.
- apps/api/cloudflare/{check,journey}.mjs, apps/api/tests/{fake-supabase,phase4.audit.test}.ts, apps/api/src/tests/automation-db-verification.ts. Reused existing workerd configuration and isolated Phase 7.1 tools. apps/web/public/{_headers,_redirects}, API, web and function env examples, ignore rules and Phase 7 documentation.
- Git remains a mixed modified/untracked workspace including earlier Phase 7 work. No commit or push. Generated dispatch bundle ignored. git diff --check passed.

## Local CPU evidence

Before changes, 15 short rows averaged 9.77 ms with four fetches, 100 maximum-length bodies 14.16 ms and full detail 10.25 ms with five fetches in the pre-snapshot run. The old 100-row request is now rejected. The new cap is a conservative tested bound, not a guaranteed hosted safe maximum.

|Final workload|CPU mean / median / p95 / max ms|Wall p50 / p95 ms|Bytes|DB fetches|
|---|---|---|---:|---:|
|15 short|5.70 / 4.88 / 11.72 / 11.72|33.38 / 41.11|10,126|2|
|20 short|4.56 / 3.91 / 9.77 / 9.77|33.03 / 36.97|13,471|2|
|15 × 5,000 characters|5.37 / 5.86 / 7.81 / 7.81|33.07 / 38.04|10,126|2|
|20 × 5,000 characters|5.21 / 5.86 / 7.81 / 7.81|32.97 / 44.68|13,471|2|
|Complete review|3.74 / 3.91 / 5.86 / 5.86|32.16 / 40.94|1,709|2|

Local workerd process CPU deltas per eight sequential requests, 12 batches per profile, 96 timed requests. Process noise and clock granularity affect results. Nearest-rank p95 equals max. No reliable p99 or individual request maximum. Wall time includes I/O. One batch mean exceeded 10 ms. Earlier runs also varied. Further optimization requires hosted traces. The final dependency update and query changes both affect comparisons.

## Executed verification

|Command or fixture|Actual result|
|---|---|
|npm run test:integration -w apps/api|144/144 passed across seven files|
|npm run test -w apps/web|45/45 passed across three files including browser and Express integration. First concurrent run had 17 failures including navigation timeouts under memory pressure. Separate run passed unchanged assertions.|
|npm run typecheck, npm run build, npm run build:cloudflare -w apps/api|Passed after correcting review message type and validation middleware types. Worker bundle 478,160 bytes gzip locally.|
|npm run lint|Exit 0, 54 warnings, zero errors|
|npm audit and npm audit --omit=dev|Zero reported vulnerabilities after upgrade|
|node supabase/functions/build.mjs and node --import tsx --test supabase/functions/dispatch.test.mjs|Bundle built. 3/3 passed covering expired, paused, invalid size, batch and deadline handling with simulated transport.|
|From apps/api, node cloudflare/check.mjs TOOL_DIR, then --bench --reviews and --bench --large|53 HTTP checks passed. CPU table above. TOOL_DIR is the isolated Phase 7.1 tool location.|
|node cloudflare/check.mjs TOOL_DIR --journey|Two PASS groups. First concurrent PostgREST startup timed out. Separate and final runs passed.|
|PostgreSQL 17 psql isolated fresh and upgrade installs, 0001–0019|307 joined fixture records preserved across 0019, both approved hashes matched. Runtime limits RLS enabled. Restricted service views and RPCs verified, direct counter access denied. 10 of 12 test admissions accepted and transaction rolled back.|
|tsx apps/api/src/tests/NAME-db-verification.ts on independent clean clones|analytics 57/57, member-security three groups and automation eight groups passed. Initial attempt to mutate an approved body was rejected by the database. Test now explicitly requires that rejection and verifies channel restoration invalidates approval.|

The browser suite exercises registration confirmation, authentication, organization management, responsive layouts on all five core screens, form errors, paging, focus, cache isolation, review conflicts and explicit scheduling. No manual screen-reader certification or hosted visual sign-off. Local workerd used signed synthetic identity, real Express, PostgREST and PostgreSQL, simulated AI and a deny-by-default Deno transport. Created and switched organization, deduplicated intake, edited and qualified a lead, generated, reviewed, edited and approved, scheduled and checked zero early claims. Advanced the fixture due time. Concurrent signed calls yielded 200/409, one attempt, one simulated acceptance and one dashboard execution. History persisted. This was not real registration, Cron, email or WhatsApp.

Security evidence includes tenant and role checks, competing invitations and approvals, last-owner protection, atomic claims, token fencing, revoked and altered approvals, cancellation, lease loss, retry ceiling, quota handling, ambiguous acceptance and one-time reconciliation. No service secret literal found in the checked frontend JS. A generic Supabase key prefix occurs in library code. Error paths and timeouts were tested with fixtures. A sustained database outage, simultaneous lead writes under production load, real framework gateway limits and a full disaster restore were not independently demonstrated. No guarantee of exactly-once delivery.

## Release decision and owner actions

1. **High release risk** — validate actual CPU and resource limits, protect public ingress, verify isolation and restore in staging before any production traffic. Current auth requires HS256. If Auth uses asymmetric keys, implement and review JWKS support first.
2. Approve a separate free staging target, configure exact origins, private bindings, Vault and sender scope using DEPLOYMENT.md. Review migrations with backup and keep dispatch paused.
3. Run every hosted check in PRODUCTION_READINESS.md, including an off-computer schedule test. Hosted results **NOT RUN**. Verify provider quotas, consent and receipts independently before authorizing real delivery.
4. **Operational risks** — free project pauses, storage and egress growth, missed wakes, unresolved provider outcomes, broad template CSP hosts and lint debt. Narrow CSP before publishing. Monitor daily, pause at thresholds and keep historical evidence. Approve production separately.

Estimated monthly infrastructure ₹0 within free limits. At one wake/minute allow 44,640 Edge calls in 31 days. Light/moderate/high model egress 0.20/1.59/6.24 GB. High exceeds free limits. AI and communication fees are separate. No paid service required for the local candidate. Zero cloud resources created, ₹0 incurred, zero real messages. Local servers stopped and all three test ports closed. The temporary password, generated fixture and log were removed. Automatic policy blocked recursive deletion of the stopped local pg_final7 cluster outside the repository.
