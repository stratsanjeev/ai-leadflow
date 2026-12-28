# Deployment runbook

**Release guidance.** Commands below are for a separately authorized release. Never target a live project from the test harness. Use an isolated free staging account first. No card, paid add-ons, automatic upgrades or live delivery. Record the release commit and previous Worker, Pages, database and Edge versions.

## Restricted production handover

- [Pages](https://ai-leadflow-7c4b.pages.dev) requires Basic username `production` and PROD_PASSWORD from the operator's ignored root .env.production.local. Then sign in with Supabase. No test login remains. Protect the entire file like a server credential. Share only the gateway password via a password manager. Rotate both values on exposure. The browser cookie lasts one hour, but a copied ticket can be reused until rotation. Close the browser to clear cached Basic credentials.
- [Worker](https://ai-leadflow-api.sanjeevgurung787.workers.dev) accepts a private gate from the Pages API service binding. Direct requests return 403. Verify /health through a trusted server with X-Production-Gate and the exact Pages Origin. Never put PROD_GATE in React. Anonymous Pages root returns 401, unauthenticated API proxy returns 403. No open public intake. Keep staging restricted since it shares this database and simulates AI. Retire or isolate staging before inviting untrusted testers or importing customer data.
- Supabase project hgeubwjvzcwyjcacllbz has 22 migrations through 0021. Auth site URL is the Pages origin and only its exact root redirect is allowed. Keep confirmation enabled. Configure authorized email delivery before relying on signup emails. ES256 JWKS verification remains mandatory. Never expose the net or cron schemas or give browser users SQL access. Supabase admin-owned PUBLIC grants still allow net usage and execution at the SQL layer despite revocation attempts. Both browser roles received PGRST106 for net. Check grants and exposed schemas again after extension upgrades.
- Current release has AI, outbound delivery and Cron off. VITE_SERVICES_PAUSED=true displays a build-time notice. Update and rebuild on operational changes. Production has no simulated provider. Cloudflare Free burst headroom is limited. A bounded run of 72 successful staging reads captured 31 CPU samples (mean 10.45 ms, p95 21, max 33, 12 over 10). Nine native samples averaged 4.67 ms, max 14. Cold isolates were not guaranteed. Use a small gated pilot only. Monitor Workers CPU errors and 5xx. Back off reads and refresh state before retrying writes. Reuse execution idempotency keys and reconcile ambiguous submissions. Do not expand traffic before checking tail latency.

### Reproduce or roll back

1. Use Node and npm from the repository root. Run `npm ci`, `npm run build -w packages/shared`. Copy app .env.example files to ignored .env files for a separate development project. Run `npm run dev -w apps/api` and `npm run dev -w apps/web` in separate shells. Keep the worker off unless testing with isolated providers. Use `npm run test:integration -w apps/api`, `npm run test -w apps/web -- --no-file-parallelism`, `npm run typecheck`, `npm run lint`, `npm audit`. The workerd lab additionally requires the disposable database in PHASE_7_SERVERLESS_PLAN.md.
2. Build `npm run build:cloudflare -w apps/api`. From apps/api run `wrangler deploy --config wrangler.production.jsonc --var CORS_ORIGIN:https://ai-leadflow-7c4b.pages.dev --var SUPABASE_URL:https://hgeubwjvzcwyjcacllbz.supabase.co --secrets-file PRIVATE_JSON_PATH`. Supply PROD_GATE and SUPABASE_SERVICE_ROLE_KEY server-side. Preserve additional live secrets on subsequent releases. Only GET auth/me and orgs use the native Fetch path. Other routes use the Express bridge.
3. In Pages project ai-leadflow-7c4b production, set encrypted PROD_GATE and PROD_PASSWORD, plain PROD_API and PROD_ORIGIN to the Worker and Pages origins without trailing slashes. Bind API to ai-leadflow-api production. Fail open must be false. Build with VITE_API_BASE_URL equal to Pages origin, VITE_SUPABASE_URL set to the exact project, VITE_SUPABASE_ANON_KEY public only, and the paused flag. Run `npm run build -w apps/web`. Copy apps/web/production/gateway.mjs to apps/web/dist/_worker.js. In dist/_headers restrict connect-src to self and the exact Supabase URL. Check assets for secrets. Run `wrangler pages deploy apps/web/dist --project-name ai-leadflow-7c4b --branch main`. Verify gate, login, headers and logout.
4. Roll back to a known gated Pages deployment and compatible Worker version using Cloudflare deployment history. Initial pair 2d2aa853 and f1f48dd9-993f-4742-a504-5e6770ce8837. If no safe version exists, block access at the gate, disable dispatch and publish a fixed build. Keep database changes forward-only. Review redacted telemetry, quotas, dependency advisories and queue outcomes weekly. Never log headers, payloads or tickets.

### Integrations and limits

Use an approved OpenAI-compatible HTTPS base URL including its API version, AI_MODEL and server-only AI_API_KEY. Enable AI_ENABLED only after checking data processing terms and enforcing a zero-spend provider cap. Default retries zero, maximum two, timeout 1–30 seconds, response limited to 128 KiB. Provider charges are separate. Use the staging entry only with synthetic data.

Run `node supabase/functions/build.mjs`. For CLI 3.7 deploy from a clean temporary workdir with supabase/config.toml containing project_id, a copy of generated dispatch/index.js under supabase/functions/dispatch and sibling index.ts containing `import './index.js';`. Run `supabase functions deploy dispatch --workdir WORKDIR --remote=hgeubwjvzcwyjcacllbz --use-api --no-verify-jwt --yes` only with the HMAC handler. Verify unsigned requests return 403. Version 1 deployed with no signing secret, no sending credentials and no enable flags. The job is already installed inactive. Do not reinstall. Provision Vault and Edge secrets below only for approved activation.

At the current three-minute interval expect up to 14,880 scheduled calls per 31 days against 500,000 monthly Edge calls. Default batch one, 75-second deadline, 150-second Free wall limit, 2 CPU seconds per invocation. Cron spacing exceeds maximum runtime. Do not add parallel schedulers. Budget 100,000 Worker requests/day shared across Workers including Pages functions, 10 ms CPU per request, 500 Pages builds/month, 500 MB database and 5 GB egress. Estimated infrastructure ₹0/month within allowances, no uptime guarantee. Pause if usage rises.

## Earlier build notes (production overrides above)

From the repository root use the lockfile and a supported Node LTS with npm. Use pinned, reviewed Wrangler and Supabase CLI installations on PATH. Keep secrets outside the repository and shell history. Avoid untrusted preview builds.

```sh
npm ci
npm run build -w packages/shared
npm run build -w apps/web
npm run build:cloudflare -w apps/api
node supabase/functions/build.mjs
```

- Pages root is the repository. Build command `npm run build -w packages/shared && npm run build -w apps/web`. Publish `apps/web/dist`. Set only VITE_API_BASE_URL (HTTPS origin without /api), VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY before build. Replace CSP wildcard connect hosts in apps/web/public/_headers with exact origins. Check _redirects SPA fallback, immutable hashed assets and HTML revalidation. Disable automatic deployment until authorized.
- Supabase Auth Site URL is the exact Pages HTTPS origin. Allow only required callback URLs. Enable email verification, configure session lifetime and confirm refresh, invitation and recovery behavior. Check SMTP restrictions before onboarding. Configure supported JWT keys and verify issuer, audience and rotation with real Auth in staging.
- Worker uses apps/api/wrangler.production.jsonc, nodejs_compat and populated process.env, compatibility date 2025-10-01. Set NODE_ENV=production, CORS_ORIGIN to the single Pages origin and SUPABASE_URL in Worker bindings. Keep SUPABASE_SERVICE_ROLE_KEY private. Set SUPABASE_JWT_ALG=ES256 and leave SUPABASE_JWT_SECRET unset. Use the exact project HTTPS origin without a trailing slash. The API pins ES256, requires a kid, validates the signature, issuer, audience, user role, subject and expiry and fetches only /auth/v1/.well-known/jwks.json from this origin. Each runtime caches keys for five minutes with a 30-second refresh cooldown and four-second timeout. Prepublish rotating keys and allow for upstream caching. Invalidate running isolates after emergency revocation. Never enable HS256 in production. Set AI_PROVIDER, AI_MODEL, AI_BASE_URL, AI_TIMEOUT_MS and AI_MAX_RETRIES as in apps/api/.env.example. Store AI_API_KEY as a secret. Use a fixed trusted provider URL. Never bind delivery credentials here.
- Edge receives SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from the platform. See supabase/functions/.env.example. Use a dedicated random 32-byte or stronger SCHEDULER_SECRET. Match DELIVERY_ORG_ID to the single authorized sender tenant. Configure RESEND_API_KEY and RESEND_FROM or WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_GRAPH_VERSION only after separate provider approval. Start DISPATCH_BATCH=1, DISPATCH_ENABLED=false. Keep the old continuous worker stopped during cutover.

## Database and scheduler

1. Pause dispatch and writes. Wait for leases and reconcile possible sends. Take encrypted off-site schema, data and role backups using Supabase CLI or compatible pg_dump. Include platform-specific Auth, Storage objects, Vault and configuration recovery separately. Test restore to isolated infrastructure. Never assume free backups. Do not restore old delivery state into an active sender.
2. Check project reference and CLI migration history. With CLI 3.7 run `supabase migration list --remote=PROJECT_REF` and `supabase db push --remote=PROJECT_REF --dry-run`. Stop for drift. Run `supabase db push --remote=PROJECT_REF` only after approval. Fresh installs have 21 entries in version-string order. Version 00051 bridges pgcrypto between 0005 and 0006 on hosted databases. Migration 0009 corrects the search paths and 0020 removes only the marked temporary wrapper. For previously migrated environments review the out-of-order 00051 entry and preview --include-all before any authorized push. Never replay applied migrations. Verify counts, ownership, grants, RLS, review hashes and pending work before writes resume.
3. Enable pg_cron, pg_net, Vault and pgcrypto. Confirm extensions.hmac and trusted roles. Provision Vault dispatch_url as https://PROJECT_REF.supabase.co/functions/v1/dispatch and dispatch_secret identical to SCHEDULER_SECRET. Restrict Vault, cron and net tables to trusted operators. Send no service key in Cron. Deploy with an external secret file and freshly generated bundle.

```sh
supabase secrets set --env-file /secure/dispatch.env --project-ref PROJECT_REF
supabase functions deploy dispatch --project-ref PROJECT_REF
```

4. Apply supabase/ops/dispatch.sql once in the approved SQL editor. It installs a disabled job. Gateway JWT checking is disabled solely for dispatch because the handler verifies the timestamped HMAC. Verify rejection before enabling. After staged verification and separate authorization set DELIVERY_ENABLED=true and DISPATCH_ENABLED=true, then run the enable statement only. Pause by running the disable statement. Removal is separate.

```sql
-- Enable
SELECT cron.alter_job(jobid, active:=true) FROM cron.job WHERE jobname='leadflow-dispatch';
-- Pause
SELECT cron.alter_job(jobid, active:=false) FROM cron.job WHERE jobname='leadflow-dispatch';
-- Remove
SELECT cron.unschedule('leadflow-dispatch');
```

## Release and recovery

Workers.dev is disabled. Configure an authorized route on an existing domain or explicitly review enabling a free workers.dev endpoint and adjust CORS and CSP. From apps/api use `wrangler deploy --dry-run` before release. Supply private bindings using the dashboard or `wrangler secret put NAME` via interactive input. Stage without public routes until bindings are ready. After approval run `wrangler deploy`. Check GET /health, 100 KB JSON rejection, generic errors, preflight, rate limits and authenticated routes. From root publish with `wrangler pages deploy apps/web/dist --project-name PROJECT_NAME` only when authorized.

For an incident pause Cron, set DISPATCH_ENABLED=false and block ingress. Inspect in-flight executions and provider receipts. Use `wrangler rollback VERSION_ID` in apps/api, restore the previous Pages production deployment in the dashboard and rebuild/redeploy the previous compatible Edge revision. Restore bindings separately. Prefer forward SQL fixes. If recovery requires a restore, validate it offline, compare execution IDs and acceptance records, quarantine possible duplicates and verify all grants before cutover. Never blindly reverse the fingerprint change. Complete PRODUCTION_READINESS.md, including observing scheduled work with the developer computer off, before enabling production.
