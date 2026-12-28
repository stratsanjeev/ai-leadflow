-- Run manually only after approval. Requires pg_cron, pg_net, pgcrypto, Vault.
-- Vault entries: dispatch_url (full HTTPS endpoint) and dispatch_secret (>=32 random characters).
BEGIN;
SELECT cron.schedule('leadflow-dispatch','*/3 * * * *',$task$
 WITH config AS (
 SELECT (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='dispatch_url') url,
 (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='dispatch_secret') secret,
 floor(extract(epoch from now()))::bigint::text ts)
 SELECT net.http_post(url:=url,headers:=jsonb_build_object('Content-Type','application/json',
 'x-dispatch-time',ts,'x-dispatch-signature',encode(extensions.hmac('leadflow-dispatch:'||ts,secret,'sha256'),'hex')),
 body:='{}'::jsonb,timeout_milliseconds:=90000)
 FROM config WHERE url ~ '^https://[a-z]{20}[.]supabase[.]co/functions/v1/dispatch$' AND length(secret)>=32;
$task$);
SELECT cron.alter_job(jobid,active:=false) FROM cron.job WHERE jobname='leadflow-dispatch';
COMMIT;
