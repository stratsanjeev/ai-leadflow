# Phase 7 review and release gates

**Current verdict — restricted pilot only.** See DEPLOYMENT.md for current URLs, release controls, quota risks and rollback. Live AI, delivery and scheduled execution are disabled. Earlier staging and release checklists below are historical.

**Decision — hosted database and Auth verified in isolation. Public deployment pending.** Keep production disabled. No hosted CPU percentile, provider delivery, uptime or production capacity has been verified.

## Security boundaries

- Pages exposes only the public Supabase URL, anon key and API base URL. Inspect generated assets, source maps, headers and redirects. Use exact production origins for CORS and replace wildcard CSP connect sources with the approved API and Supabase hosts. Reject preview origins by default. Never share browser storage or caches across signed-in users. Sign out and test account switching.
- Express verifies tokens, organization membership and action permissions. The service role bypasses RLS. Keep its key restricted to backend runtimes, require explicit tenant predicates on every lookup and never trust an organization supplied by the browser alone. Recheck SQL owners, grants, search paths and direct PostgREST access after every schema change. Anon and authenticated must have no queue control, review view or runtime admission privileges. Verify other tenants receive neither data nor existence information.
- A list summary cannot authorize approval. Fetch the current review, require explicit confirmation and reject competing edits or changed versions. Revoke before submission to stop work. A cancellation cannot recall a provider request already sent.
- Bound request sizes and polling. Local throttling is per isolate. Public intake additionally shares bounded database counters. Collisions can throttle unrelated visitors and floods can consume Worker and database quotas before rejection. Monitor abuse and restrict ingress before launch. Log correlation IDs, counts and status only. Inspect platform logging separately for URLs, auth headers, request bodies, provider content and customer data. Rotate exposed credentials and invalidate prior sessions.
- Restrict AI endpoints to operator-controlled HTTPS hosts. Treat lead text and generated content as untrusted. Require human review, consent, sender/domain verification and applicable templates. Never enable an unbudgeted provider. Scheduler signatures authorize a wake-up only. Replays are rejected. Disable Cron during key rotation and investigate all uncertain attempts before resubmission.

## Hosted acceptance checklist — full deployment still pending

Database installation, hosted signup via admin-generated link, login, session refresh, tenant checks, browser grants and rollback-only queue checks passed with a local API. Public email signup, actual hosted Workers, Pages, Cron, Edge and live delivery remain unverified. See DEPLOYMENT.md for the current ES256 and migration requirements.

Use a separate approved staging project with synthetic tenants, disabled live egress and a controlled delivery stub. Never point tests at production. Record versions, trace IDs, counts, timings and redacted evidence.

1. Restore a backup into scratch. Apply pending versions there first. Compare row counts, approval versions and queue states. Check RLS and grants as anon, authenticated and service role. Confirm the old schema cannot be used by the new app.
2. Check Pages direct deep links, missing assets, CSP, preflight from allowed and denied origins, no-store API responses and browser bundle secrets. Verify signup, redirect, login, invalid credentials, expired tokens, refresh and sign-out. Exercise dashboard, leads, details, approvals, automations and organizations at desktop and mobile widths.
3. Create A and B, switch repeatedly under delayed responses, try foreign IDs, mixed roles, last-owner changes and competing invitations. Race duplicate intake, lead edits and review submissions. Expect one winner, safe errors and no leaked state. Qualify, generate, edit, approve and explicitly schedule. Compare history and analytics.
4. Measure actual Workers CPU and wall time separately on warm and cold traffic across each route, short and large summaries, detail, validation failures and concurrency. Collect at least 1,000 calls per critical profile within budget across days. Record p50/p95/p99, max, subrequests and resource errors. Block release on CPU failures or insufficient headroom. Never use local process averages as a quota guarantee.
5. Test Vault, Cron, pg_net and Edge gateway in isolation. Reject missing, stale, forged and replayed signatures. Race calls, verify no early claims, one submission and durable history. Disable Cron, confirm no further starts, re-enable and check backlog. Kill before and after submission, revoke a claim, simulate timeout, lost ACK, rate limit, permanent error and exhaustion. Confirm safe recovery or quarantine and manual reconciliation. Verify Edge CPU, memory and wall times under load. Live provider tests require separate explicit consent.
6. Exercise rollback, restore and key rotation. Assign an operator to check missed ticks, oldest due age, failed/uncertain counts, CPU failures, provider quotas and monthly usage daily. Pause dispatch if duplicate risk, quota exhaustion or unverifiable delivery occurs.

## Monthly model

31 days, one dispatch per minute including idle calls = 44,640 of [500,000 invocations](https://supabase.com/docs/guides/platform/manage-your-usage/edge-function-invocations). A batch of one gives at most 1,440 attempts per day before failures, retries, slow jobs or downtime. Five is a ceiling, never a throughput promise. [Edge limits](https://supabase.com/docs/guides/functions/limits) include 2 s CPU, 150 s wall and 256 MB. [Workers Free](https://developers.cloudflare.com/workers/platform/limits/) allows 100,000 requests/day, 10 ms CPU, 128 MB and 50 external subrequests. [Pages Free](https://developers.cloudflare.com/pages/platform/limits/) allows 500 builds/month.

Assume 10 KB uncached database egress/API call, 1 KB/idle tick and 10 KB stored per completed job including history. Illustrative decimal estimates exclude auth, AI, retries, indexes, leads, net/Cron logs and backups. Measure actual usage and revise.

|Daily API / jobs|Monthly egress|Job growth/month|Assessment|
|---|---:|---:|---|
|500 / 10|0.20 GB|3.1 MB|Light pilot|
|5,000 / 80|1.59 GB|24.8 MB|Monitor storage and provider caps|
|20,000 / 500|6.24 GB|155 MB|Over egress and free email limits|

[Supabase Free](https://supabase.com/pricing) has 500 MB database, 5 GB uncached egress and 50,000 MAU. At these assumptions 5 GB allows about 15,985 API calls/day before overhead. Every continuously open minute poll costs 44,640 requests/month per endpoint. Check usage at 50%, reduce polling and batch load at 70%, suspend nonessential traffic before 90%. Review retention without losing audit evidence. Free projects may pause after inactivity. No uptime guarantee.

Estimated infrastructure **₹0/month** within free quotas. Stop at limits. [Workers AI](https://developers.cloudflare.com/workers-ai/platform/pricing/) has 10,000 free neurons/day if using a compatible model and endpoint. Measure per qualification and generation. [Resend](https://resend.com/docs/knowledge-base/resend-sending-limits) caps free usage at 100/day and 3,000/month. Sender domain costs may apply. [WhatsApp](https://business.whatsapp.com/products/platform-pricing) may charge per template. Leave paid features off. No paid service is required for local verification.
