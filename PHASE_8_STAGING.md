# Phase 8 — Restricted staging performance

**Production blocked.** The mean and p95 improved. The maximum and zero-overage targets failed. Keep recurring Cron, live outreach and public deployment disabled.

API version `6b236bde-d1d3-41bb-92da-395100b26684` on the existing ai-leadflow-staging-api Worker. No change to Pages, the database schema, auth signing configuration or delivery policy.

## Hosted measurements

Cloudflare tail for the API Worker, in milliseconds. Paths omit /api and redact identifiers. The final sample covers requests via gated Pages and direct gated Worker calls, including concurrent groups of two and three. Tests used two synthetic accounts, small tenant data, simulated AI and an isolated dispatch adapter. The tail omits some calls. Only observed CPU events count. Wall time includes I/O and is reported separately. Percentiles use nearest rank. Small route samples cannot establish tail reliability. Startup timing and heap are separate from per-request CPU.

|Route or run|N|Mean|Median|p95|p99|Max|>10|CPU failures|Wall p50|Wall p95|
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|Historical Phase 7|49|4.57|4|13|—|20|3|0|—|—|
|Unchanged baseline|42|3.55|3|8|10|10|0|0|310|1222|
|Final staging|306|2.94|3|6|9|12|2|0|313|620|
|Before GET /leads/:id|3|4.67|4|7|7|7|0|0|508|640|
|Before POST /leads/:id/:id/messages|3|8|8|9|9|9|0|0|1222|1226|

### Final API by route

|Route or run|N|Mean|Median|p95|p99|Max|>10|CPU failures|Wall p50|Wall p95|
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|GET /analytics/overview|21|3.62|3|6|8|8|0|0|322|365|
|GET /approvals/:id|27|2.89|3|4|5|5|0|0|307|384|
|GET /approvals/:id/:id|27|2.26|2|3|5|5|0|0|311|328|
|GET /auth/me|33|1.67|1|10|12|12|1|0|1|176|
|GET /automations/:id/executions|22|2.41|2|3|4|4|0|0|309|385|
|GET /automations/:id/executions/:id|17|3.82|3|7|7|7|0|0|615|782|
|GET /automations/:id/workflows|19|2.68|2|6|6|6|0|0|305|516|
|GET /leads/:id|44|3|3|5|6|6|0|0|320|415|
|GET /leads/:id/:id|20|4.4|4|6|6|6|0|0|476|625|
|GET /orgs|26|2.58|2|6|12|12|1|0|159|244|
|GET /orgs/:id|14|2.43|2|5|5|5|0|0|306|470|
|GET /orgs/:id/members/me|21|3|3|5|5|5|0|0|466|560|
|PATCH /approvals/:id/:id|1|4|4|4|4|4|0|0|485|485|
|PATCH /leads/:id/:id|1|7|7|7|7|7|0|0|618|618|
|POST /approvals/:id/:id/approve|2|2.5|2.5|3|3|3|0|0|297|445|
|POST /approvals/:id/:id/reject|1|3|3|3|3|3|0|0|481|481|
|POST /approvals/:id/:id/revoke|1|2|2|2|2|2|0|0|320|320|
|POST /automations/:id/:id/cancel|1|3|3|3|3|3|0|0|292|292|
|POST /automations/:id/execute|2|5.5|5.5|6|6|6|0|0|325|616|
|POST /leads/:id/:id/messages|4|6.25|6.5|7|7|7|0|0|924|955|
|POST /leads/:id/:id/qualify|1|9|9|9|9|9|0|0|930|930|
|POST /orgs/:id/invite|1|7|7|7|7|7|0|0|159|159|

Targets: mean <4 and p95 <7 and p99 <10 met. Maximum ≤10 and zero overages missed. No observed CPU-limit failures.

## Investigation and decisions

- Original checkpoint d205f2f had 49 historical observations with no reliable per-request mapping for all three overages. A new 42-event baseline included the unchanged Worker redeployment fb9705fb-0993-4f72-b678-6f8b2e28a073. The query-only build recorded a 15 ms GET /api/orgs in the first concurrent pair. In the final direct probe, the opening concurrent requests to GET /api/auth/me and GET /api/orgs each used 12 ms. Both completed. First-use paths overlap Express initialization, JWKS retrieval and verification, and client startup. Tail data cannot assign exclusive CPU to individual functions or prove an isolate was cold.
- First two auth requests after matched redeploys used 10/1 ms before and 9/2 ms after. The corresponding organization lists used 8/2 and 5/3 ms. Script startup changed from 84 to 88 ms and gzip from 510.00 to 510.10 KiB. Warm requests benefit from existing key caching. Kept signature verification, issuer, audience, expiry, rotation, RBAC and tenant checks unchanged. No reliable evidence justified a framework rewrite, skipping parsing, caching user responses or changing JSON serialization. One baseline review took 11,715 ms wall and 2 ms CPU.
- apps/api/cloudflare/index.ts and src/db/supabase.ts now initialize the singleton service client at Worker startup without browser session initialization. No user state or network query is shared. tests/admin-client.test.ts verifies no initialization I/O, client reuse and server headers.
- src/services/aiMessage.ts and src/types/database.ts use the composite tenant/lead relationship for one draft-context projection instead of three reads. Selected fixture JSON decreased from 1,285 to 769 bytes. Checks exclude foreign, stale and incomplete qualifications. src/services/leads.ts requests the page and exact filtered total together. A count-only fallback preserves out-of-range behavior. Tests in fake-supabase.ts, leads.audit.test.ts and phase4.audit.test.ts cover projections and calls. Lead list, detail and mock generation are distinct operations. Read-heavy samples and small write counts limit before/after conclusions.

## Safety and reliability

- Verified 18 RLS-enabled tables, 53 policies, no direct browser table grants or non-trigger public RPC access and service-role claim permission. Hosted checks covered two tenants, role denial, invalid JWT, stale review, approval, rejection, revocation, scheduling, duplicate enqueue, cancellation and filtering. Local ES256 tests cover issuer, signature, audience, expiry, key rotation and failed refresh.
- Concurrent manual Edge invocations returned 200/409. Simulated 429 backoff prevented an early retry and the later wake succeeded on attempt two. The temporary function was removed. A hosted rollback-only fixture checked tenant-scoped atomic claim, stale-token rejection, abandoned lease recovery and uncertain-delivery quarantine. No external submission. Across the two campaigns Edge reported 431–2,462 ms elapsed and 11–12 MB JS heap. Edge CPU and total memory were not measured. Dispatch runs outside the API Worker.
- npm run test:integration -w apps/api passed 148 tests. Gateway 1/1 and dispatch 3/3 passed. npm run typecheck, npm run build, npm run build:cloudflare -w apps/api and npm run lint passed. npm audit reported zero known vulnerabilities. The 54 existing explicit-any warnings reduce static guarantees, especially for database mappings. 13 diagnostic, 27 test and 14 backend warnings. No confirmed regression from these warnings.
- Frontend regression ran serially with 44/45 passing. The navigation timeout passed on isolated retry without a timeout or assertion change. The test accounts and organizations were removed. Final counts were zero for users, sessions, organizations, members, leads, messages, approvals and jobs. Database size 13,907,635 bytes. Cron absent.
- [Workers Free](https://developers.cloudflare.com/workers/platform/limits/) allows 100,000 requests/day, 10 ms CPU, 128 MB and 50 external subrequests. Budget for both Pages gate and API. [Supabase Free](https://supabase.com/pricing) includes a 500 MB database and 5 GB uncached egress. A hypothetical minute schedule uses 44,640 of [500,000 monthly invocations](https://supabase.com/docs/guides/platform/manage-your-usage/edge-function-invocations) in 31 days. [Edge limits](https://supabase.com/docs/guides/functions/limits) include 2 s CPU, 150 s wall and 256 MB memory. No paid resource or provider enabled. Estimated infrastructure ₹0 within quotas. Account-wide consumption and billing were not audited.

## Options requiring separate approval

1. Pilot a native Fetch handler for the two first-use routes, sharing the same verification, membership and schema code. Reduces Node bridge work but requires contract parity testing and may leave cryptographic startup cost unchanged.
2. Test moving heavy authenticated endpoints to Supabase Edge behind the restricted gateway. More CPU headroom, with additional latency, a shared invocation budget and another runtime to validate. Neither option was implemented.

## Rollback

Restrict ingress if necessary. From apps/api verify the account and versions with `wrangler deployments list --config wrangler.staging.jsonc`. Restore the prior gated baseline with `wrangler rollback fb9705fb-0993-4f72-b678-6f8b2e28a073 --config wrangler.staging.jsonc` after checking bindings. Recheck access denial, authenticated org reads, approval details and tenant boundaries. No Pages or database rollback is needed.
