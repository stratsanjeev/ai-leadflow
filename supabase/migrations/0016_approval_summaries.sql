BEGIN;
SET LOCAL lock_timeout='5s';
CREATE VIEW public.approval_summaries WITH (security_invoker=true) AS
SELECT a.id,a.organization_id,a.lead_id,a.status,a.created_at,a.updated_at,
 jsonb_build_object('id',a.id,'organizationId',a.organization_id,'leadId',a.lead_id,'messageId',a.message_id,
 'status',a.status,'createdAt',a.created_at,'revokedAt',a.revoked_at) approval,
 CASE WHEN l.id IS NOT NULL THEN jsonb_build_object('id',l.id,'organizationId',l.organization_id,
 'fullName',left(l.full_name,120),'company',left(l.company,120)) END lead,
 CASE WHEN m.id IS NOT NULL THEN jsonb_build_object('id',m.id,'organizationId',m.organization_id,'leadId',m.lead_id,
 'messageType',left(m.message_type,64),'channel',m.channel,'subject',left(m.subject,120)) END message
FROM public.approval_queue a
LEFT JOIN public.leads l ON l.organization_id=a.organization_id AND l.id=a.lead_id
LEFT JOIN public.follow_up_messages m ON m.organization_id=a.organization_id AND m.lead_id=a.lead_id AND m.id=a.message_id;
REVOKE ALL ON public.approval_summaries FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.approval_summaries TO service_role;
COMMIT;
