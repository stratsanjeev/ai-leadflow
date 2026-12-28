# Native delivery operations

## Production controls

Production dispatch is paused. See DEPLOYMENT.md for current release settings. For Resend verify the sending domain and set RESEND_FROM and RESEND_API_KEY. For WhatsApp configure the approved business number, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_ACCESS_TOKEN and WHATSAPP_GRAPH_VERSION. Only use permitted conversation windows and consented contacts. This text adapter does not authorize template-only outreach. Verify free quotas before any test. Bind DELIVERY_ORG_ID to the authorized organization. Keep DELIVERY_ENABLED=false until sender verification, consent and sandbox review are complete. Local npm run worker -w apps/api requires that same explicit switch. Never run local workers against production during tests.

Before enabling, review all pending jobs, pause other schedulers, set SCHEDULER_SECRET to the same random value as Vault dispatch_secret, pin dispatch_url to the project and confirm signed, expired and replay handling. Keep DISPATCH_BATCH=1 initially. Enable both Edge switches and activate Cron only after authorization. Pause Cron and disable both flags before incident response. Reconcile uncertain outcomes with provider records before allowing any new send.

Include opt-out instructions in reviewed content. Monitor replies and record refusals immediately using Record opt-out on Lead Details (Owner/Admin). This blocks that lead and its current normalized email and phone across that organization, including re-imports. Suppression records persist after lead deletion and contain contact identifiers. Restrict access and review retention. Previously admitted submissions cannot be recalled. No automated inbound unsubscribe processing. Use supabase/ops/verify-suppression.sql only on an isolated empty test queue.


## Local setup

Use Node.js 22 or newer and npm from the repository root. Install workspace dependencies with `npm ci` on a fresh checkout. Build the shared package before running either process.

1. Back up the development database and stop old API writers and workers. Drain or reconcile in-flight requests first. Apply migrations in order through 0019_bind_delivery_version.sql on PostgreSQL 15+. Apply only outstanding migrations. Migration 0011 validates qualification ownership, restricts direct access to the service role and exposes completed scores through a server-only view. Never run older migrations over a hardened schema. The migration locks affected tables and validates tenant relationships. If mismatched references or deleted requesters cause rollback, investigate the records with the tenant owner and correct them before retrying. Do not disable constraints. Test in staging before scheduling maintenance.
2. Copy `apps/api/.env.example` to `apps/api/.env` only if the file is absent. Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_JWT_SECRET, PORT and CORS_ORIGIN. Supply the existing backend AI settings for draft generation. Keep all secrets server-side and out of source control.
3. Set DELIVERY_ORG_ID to the organization UUID for this worker. Use separate process environments and sender credentials for each organization. Configure a verified Resend sender address and API key for email. For WhatsApp Cloud API supply a token, numeric phone number ID and a supported Graph API version including its leading v. Use E.164 recipients with a leading plus. The WhatsApp adapter submits free-form text only. Check consent and messaging-window eligibility before approval. No template or receipt processing is included. Provider accounts may have usage limits or fees.
4. Use a dedicated test account and controlled recipients. Starting a configured worker can send **real messages** for queued approvals. For offline testing use the automated tests below. Missing tenant configuration, zero usable channels, partial credentials or a failed organization lookup prevent startup. A completely disabled channel stays queued until a configured worker polls for it. Startup checks credential shape and organization visibility. Provider account validity requires a controlled live test.

Run these in PowerShell from the project root. Keep both terminals open.

**Terminal 1 — API**

```powershell
npm run build -w @ai-leadflow/shared
npm run dev:api
```

**Terminal 2 — worker**

```powershell
npm run worker -w @ai-leadflow/api
```

For compiled execution build the shared package and API, then run `npm run worker:start -w @ai-leadflow/api`. The worker requires the backend Supabase URL and service key. Restrict access to that privileged process. Use separate runtime secrets in production. Default concurrency is 2 per process (1–8), with a 2000 ms idle poll (250–60000). No hosted queue or scheduler is required.

## Approval and revocation

The approval API now requires expectedVersion. Display the reviewed message, channel and recipient together. Read message.reviewVersion from generation, edit or approval detail and send that exact UUID to POST /api/approvals/:orgId/:approvalId/approve with optional notes. Do not silently refresh the UUID. A missing version returns 400. On 409 reload the content and obtain fresh human review.

Approval expires after 30 days. A scheduled submission must precede expiresAt. Leave at least five seconds for authorization and additional time for worker availability. Pre-0010 approvals have no expiry proof and cannot authorize new sends. Check provider records before regenerating and reviewing replacements. Existing unsigned drafts require regeneration.

Admins and owners can POST /api/approvals/:orgId/:approvalId/revoke. A committed revocation blocks delivery and cancels eligible work, including an unsubmitted claim. Read revokedAt separately from the historical approval status. The final database authorization and revocation serialize on the job row. Once authorization wins, revocation cannot recall that submission. The worker uses the exact payload returned, checks its organization, key and channel, and refuses to start after five seconds including database round-trip time. A lost response goes through uncertain recovery. A provider can finish processing after the window.

## HTTP contract

All endpoints use a bearer access token under `/api/automations/:orgId`. Organization members can read. Admins and owners can mutate. Approval alone does not queue a send.

| Method and path | Behavior |
| --- | --- |
| POST /execute | Supply approvalId, optional idempotencyKey (8–200 characters), scheduledAt and timeZone. Returns 202 with executionId, status and replayed, or 200 on replay. |
| GET /executions | Filter by status and paginate with limit and offset. |
| GET /executions/:executionId | Includes attempts, approval and message status and sanitized results. |
| POST /:executionId/cancel | Cancel a pending job. |
| POST /:executionId/retry | Requeue an eligible failed job after resolving the cause. |
| POST /:executionId/reconcile | Admin or owner only. Supply decision (accepted or not_accepted) and evidenceRef (4–128 letters, digits, dots, underscores, colons or hyphens). |
| GET /stats | Counts by state and overdue jobs. |
| GET /workflows | List workflow metadata. |

Omit scheduledAt for immediate work. For a delay, compute the desired future instant and send an ISO timestamp with Z or an explicit offset. For example, `2030-06-12T12:00:00+05:45` and `Asia/Kathmandu`. The timestamp determines the instant. The optional IANA zone must match the offset at the submitted instant, including daylight saving time. Resolve ambiguous local times before submission. Use the same approval, key and schedule for replays. One logical delivery is allowed per message. A cancelled job cannot be resumed. Regenerate and review any changed or legacy draft before enqueueing.

## Recovery and monitoring

- A row in automation_executions is the durable job. Check dueAt, attemptCount, retryable, errorMessage, result and attempts. The first two confirmed transient failures delay execution by 30 and 60 seconds plus up to 5 seconds of jitter. Provider Retry-After delays take precedence over shorter backoff. Check retryAfter before manual retries. Quota and credential failures require operator action. Further retries after three attempts require operator action. Five attempts is the hard limit. Only confirmed rate limits, abandoned pre-send work and corrected configuration failures are eligible for retry.
- Before releasing the payload, PostgreSQL checks the worker token, current reviewer and requester roles, organization, workflow, lead, channel, recipient, approved content and review state. Direct browser mutations and legacy result callbacks are disabled. The claim expires after 90 seconds and is renewed once at send authorization. Provider requests have a 15-second timeout.
- Ctrl+C or SIGTERM stops polling and drains in-flight work. Pending jobs wait while workers are down. On restart, expired claims without send authorization can be retried. After authorization, a lost acknowledgement, timeout, server error or expired lease leaves the job uncertain. Automatic and manual retry are blocked. Check provider records using the execution ID, provider reference when available, recipient and attempt time. Never requeue an ambiguous delivery. If non-acceptance is confirmed, record evidence and obtain fresh review for a replacement. Record the verified outcome once through the reconciliation route. Store only a case identifier and keep supporting evidence in a restricted system. The separate ledger records the operator, evidence reference, outcome and timestamp. The original uncertain state remains in historical counts. Inspect result.reconciliation to distinguish resolved jobs. Neither decision enables retry. A replacement requires independent human review.
- Success means the provider returned a submission ID. Email uses a stable provider idempotency key. WhatsApp has no assumed provider-side deduplication. No distributed transaction spans PostgreSQL and a messaging provider.
- Continuous processing requires an always-running supervised Node.js process, database connectivity and outbound HTTPS. Monitor worker liveness externally, overdue jobs, failures and uncertain outcomes. Sleeping or intermittent free hosting delays work. Allow at least 75 seconds for graceful shutdown.

## Verification

Run `npm run test:integration -w @ai-leadflow/api -- tests/automation.audit.test.ts tests/delivery.test.ts tests/analytics.audit.test.ts tests/phase4.audit.test.ts` for mocked tests. No external delivery occurs.

Database suites require a **fresh disposable local** PostgreSQL database named leadflow_queue_test, the Supabase roles and auth schema, and migrations 0001–0015. Set PGHOST to 127.0.0.1 and supply PGPORT, PGDATABASE, PGUSER and PGPASSWORD securely. The test user needs fixture privileges and permission to assume service_role. Run `npm run test:phase5-db-verification -w @ai-leadflow/api` and `npm run test:analytics-db-verification -w @ai-leadflow/api` on separate fresh copies. These suites write fixtures and advance lease times. Never point them at a running queue. The older Phase 4 migration suite is restricted to a separate disposable pre-0010 database called leadflow_phase4_test.

## Backend migration 0012

Apply after 0011 with old API writers stopped. Test on a copy first. Adding a UUID default and building the intake index can require table rewrites, disk space and locks. The lock timeout only bounds lock acquisition. Back up before applying and coordinate API and schema rollback. Refresh the PostgREST schema cache and verify RPC visibility before restarting the API.

The authenticated API is the access path for tenant tables and profiles. Browser roles lose direct table privileges. Check any existing consumers before upgrading. Member listing now returns data and pagination with limit, offset, total and hasMore.

Before upgrading, review historical qualification provenance, malformed JSON evidence and score/tier mismatches. Rows without a verified input revision remain stored but are omitted from current scores, prompts and daily qualification counts. Requalify intentionally after checking provider configuration and cost. The current result replaces the previous row on success. Export historical results separately if immutable history is required.

Qualification claims expire after five minutes. A changed input invalidates the old score immediately and allows a fresh claim. An expired or superseded caller cannot publish. No automatic AI retries run on conflict. Public intake uses a transaction-scoped lock per organization and normalized email with a rolling 24-hour window. Its rate limiter is per API process. Verify trusted proxy settings before production use.

## Backend migration 0013

Apply after 0012 before starting the updated API. Drain older API writers first. Check the PostgREST schema cache for change_member_role and submit_public_lead. The service role retains UPDATE only on the trigger-managed organization_members.updated_at column for delivery row locks. Role changes and audit entries commit together. Browser roles cannot invoke legacy approval and membership helpers.

Public intake validates PostgreSQL-compatible text before resolving destinations. Valid submissions use one RPC with an empty result and the same HTTP acknowledgment. This does not guarantee constant response times. Historical numeric evidence must exclude positiveSignals, concerns and recommendedNextAction. Invalid evidence is returned as null.

Run `npm run test:member-security-db-verification -w @ai-leadflow/api` on a fresh disposable local database as described above. This suite writes fixtures and tests competing role changes using separate database sessions.

## Backend migration 0014

After 0013, drain old writers before applying 0014_review_concurrency.sql once. Refresh the PostgREST schema cache and verify the six-argument edit_draft RPC. Upgrade the API and web client together. Edit, reject and approve require expectedVersion from the reviewed message. A 409 requires a fresh review.

## Phase 6.1 — migration 0015

Drain old API writers before upgrading. Apply 0015 after 0014, refresh the PostgREST schema cache and use matching API, shared and web versions. Existing-account invitations now require the verified actor and original membership ID. The service-only invite_member RPC locks that membership, checks Owner/Admin authority, resolves a unique existing account and inserts atomically. No mail is sent. The API still needs membership INSERT for initial organization onboarding. Workflow rows and both aggregate responses carry a required organizationId.

Local PostgreSQL 17 verification used disposable databases with simulated Supabase roles and auth.users. A fresh sequence passed through 0015. A populated 0013 upgrade preserved a pending review through 0014. A forced function-name conflict rolled back the intermediate rename and function replacement. The queue suite verified review locks, rollback, privileges, invitation revocation and duplicate prevention. The analytics suite passed 57 checks. Before a live rollout, verify actual function ownership, auth.users lookup and row-lock permissions, browser denials, PostgREST signatures and cache refresh in staging.

## Phase 7 scheduled dispatch

Follow DEPLOYMENT.md for installation, pause, removal and rollback. The Node worker remains available locally. Production uses short signed wakes every minute and requires no developer machine. Cron and Edge availability determine latency. Jobs stay in PostgreSQL when paused. No process or delivery is guaranteed to run continuously.

The Edge handler verifies HMAC-SHA256 over leadflow-dispatch:<unix seconds> and checks freshness before any queue access. admit_dispatch admits increasing timestamps only. The handler processes one tenant serially, one claim by default and at most five. Stop starting claims at 10 seconds and abort remaining network work at 75 seconds. Provider timeout is 15 seconds. Counts denote processed claims, including invalidations. Consult database outcomes for actual acceptance. Observe dispatch_complete and dispatch_interrupted by request ID. Monitor Cron history and pg_net responses separately because a scheduled HTTP request can still fail.

processNext reuses atomic claims and final authorization. A token fences stale workers. Migration 0019 includes review_version and upgrades matching approved hashes only. Pause writers during migration. Investigate mismatches without recomputing them manually. Pre-submit lease loss allows recovery. After possible submission, an expired lease, lost response or ambiguous result requires quarantine. Retry only definitive retryable failures within the database attempt ceiling. A provider reference records acceptance, not inbox delivery. No receipt webhook or exactly-once guarantee. Correlate uncertain rows with provider records and use the existing one-time audited reconciliation. Never clear the state to force a retry.
