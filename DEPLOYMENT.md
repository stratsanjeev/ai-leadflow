# Deployment runbook

**Release guidance.** Commands below are for a separately authorized release. Never target a live project from the test harness. Use an isolated free staging account first. No card, paid add-ons, automatic upgrades or live delivery. Record the release commit and previous Worker, Pages, database and Edge versions.

## Build and environment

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
- Worker uses apps/api/wrangler.jsonc, nodejs_compat and populated process.env, compatibility date 2025-10-01. Set NODE_ENV=production, CORS_ORIGIN to the single Pages origin and SUPABASE_URL in Worker bindings. Keep SUPABASE_SERVICE_ROLE_KEY private. Set SUPABASE_JWT_ALG=ES256 and leave SUPABASE_JWT_SECRET unset. Use the exact project HTTPS origin without a trailing slash. The API pins ES256, requires a kid, validates the signature, issuer, audience, user role, subject and expiry and fetches only /auth/v1/.well-known/jwks.json from this origin. Each runtime caches keys for five minutes with a 30-second refresh cooldown and four-second timeout. Prepublish rotating keys and allow for upstream caching. Invalidate running isolates after emergency revocation. Never enable HS256 in production. Set AI_PROVIDER, AI_MODEL, AI_BASE_URL, AI_TIMEOUT_MS and AI_MAX_RETRIES as in apps/api/.env.example. Store AI_API_KEY as a secret. Use a fixed trusted provider URL. Never bind delivery credentials here.
- Edge receives SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from the platform. See supabase/functions/.env.example. Use a dedicated random 32-byte or stronger SCHEDULER_SECRET. Match DELIVERY_ORG_ID to the single authorized sender tenant. Configure RESEND_API_KEY and RESEND_FROM or WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_GRAPH_VERSION only after separate provider approval. Start DISPATCH_BATCH=1, DISPATCH_ENABLED=false. Keep the old continuous worker stopped during cutover.

## Database and scheduler

1. Pause dispatch and writes. Wait for leases and reconcile possible sends. Take encrypted off-site schema, data and role backups using Supabase CLI or compatible pg_dump. Include platform-specific Auth, Storage objects, Vault and configuration recovery separately. Test restore to isolated infrastructure. Never assume free backups. Do not restore old delivery state into an active sender.
2. Check project reference and CLI migration history. With CLI 3.7 run `supabase migration list --remote=PROJECT_REF` and `supabase db push --remote=PROJECT_REF --dry-run`. Stop for drift. Run `supabase db push --remote=PROJECT_REF` only after approval. Fresh installs have 21 entries in version-string order. Version 00051 bridges pgcrypto between 0005 and 0006 on hosted databases. Migration 0009 corrects the search paths and 0020 removes only the marked temporary wrapper. For previously migrated environments review the out-of-order 00051 entry and preview --include-all before any authorized push. Never replay applied migrations. Verify counts, ownership, grants, RLS, review hashes and pending work before writes resume.
3. Enable pg_cron, pg_net, Vault and pgcrypto. Confirm extensions.hmac and trusted roles. Provision Vault dispatch_url as https://PROJECT_REF.supabase.co/functions/v1/dispatch and dispatch_secret identical to SCHEDULER_SECRET. Restrict Vault, cron and net tables to trusted operators. Send no service key in Cron. Deploy with an external secret file and freshly generated bundle.

```sh
supabase secrets set --env-file /secure/dispatch.env --project-ref PROJECT_REF
supabase functions deploy dispatch --project-ref PROJECT_REF
```

4. Apply supabase/ops/dispatch.sql once in the approved SQL editor. It installs a disabled job. Gateway JWT checking is disabled solely for dispatch because the handler verifies the timestamped HMAC. Verify rejection before enabling. After staged verification and separate authorization set DISPATCH_ENABLED=true, then run the enable statement only. Pause by running the disable statement. Removal is separate.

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
