BEGIN;
SET LOCAL lock_timeout='5s';
-- Maintenance window only. Preserve the existing approval hash check before
-- binding the current revision of unchanged, pre-upgrade approved messages.
LOCK TABLE public.approval_queue, public.follow_up_messages IN SHARE ROW EXCLUSIVE MODE;
CREATE TEMP TABLE matched_reviews ON COMMIT DROP AS
 SELECT a.id FROM public.approval_queue a JOIN public.follow_up_messages m
 ON m.id=a.message_id AND m.organization_id=a.organization_id AND m.lead_id=a.lead_id
 WHERE a.status='approved' AND a.delivery_hash=public.delivery_fingerprint(m);
CREATE OR REPLACE FUNCTION public.delivery_fingerprint(m public.follow_up_messages) RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog,extensions,public,pg_temp AS $$
 SELECT encode(digest(jsonb_build_array(m.organization_id,m.lead_id,m.id,m.channel,
   m.recipient,m.subject,m.body,m.message_type,m.review_version)::text,'sha256'),'hex')
$$;
UPDATE public.approval_queue a SET delivery_hash=public.delivery_fingerprint(m)
FROM public.follow_up_messages m, pg_temp.matched_reviews r
WHERE a.id=r.id AND m.id=a.message_id AND a.organization_id=m.organization_id AND a.lead_id=m.lead_id;
COMMIT;
