BEGIN;
SET LOCAL lock_timeout='5s';
-- One statement snapshot. Only the API can read it and its mappers allowlist fields.
CREATE VIEW public.review_snapshot WITH (security_invoker=true) AS
SELECT a.id,a.organization_id,to_jsonb(a) approval,to_jsonb(m) message,
 case when l.id is not null then jsonb_build_object('id',l.id,'organization_id',l.organization_id,'full_name',l.full_name,'email',l.email,'company',l.company,'status',l.status) end lead,
 coalesce((select jsonb_agg(to_jsonb(h) order by h.created_at,h.id) from public.approval_history h
 where h.organization_id=a.organization_id and h.approval_id=a.id and h.message_id=a.message_id and h.lead_id=a.lead_id),'[]'::jsonb) history
FROM public.approval_queue a
LEFT JOIN public.leads l ON l.organization_id=a.organization_id AND l.id=a.lead_id
LEFT JOIN public.follow_up_messages m ON m.organization_id=a.organization_id AND m.lead_id=a.lead_id AND m.id=a.message_id;
REVOKE ALL ON public.review_snapshot FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.review_snapshot TO service_role;
COMMIT;
