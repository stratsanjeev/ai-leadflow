-- Requires 0010 and PostgreSQL 15+. Validate all existing rows or roll back.
BEGIN;
SET LOCAL lock_timeout = '10s';
ALTER TABLE public.lead_qualifications
  ADD CONSTRAINT qualification_tenant_lead_fk FOREIGN KEY (organization_id,lead_id)
    REFERENCES public.leads(organization_id,id) ON DELETE CASCADE,
  ADD CONSTRAINT qualification_tenant_lead_key UNIQUE (organization_id,lead_id);

-- Only the server can publish qualifications. Existing per-lead uniqueness is retained.
REVOKE ALL ON public.lead_qualifications FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.lead_qualifications TO service_role;

-- Keep unqualified leads, but never fall back to stale or client-written lead scores.
CREATE VIEW public.leads_with_qualification WITH (security_invoker=true) AS
SELECT l.id,l.organization_id,l.full_name,l.email,l.phone,l.company,l.lead_source,
       l.interested_service,l.enquiry_message,l.assigned_to,l.status,l.priority,
       q.ai_score,q.ai_score_tier,l.is_archived,l.created_at,l.updated_at
FROM public.leads l
LEFT JOIN public.lead_qualifications q
  ON q.organization_id=l.organization_id AND q.lead_id=l.id AND q.status='completed';
REVOKE ALL ON public.leads_with_qualification FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.leads_with_qualification TO service_role;

CREATE OR REPLACE FUNCTION analytics_overview(
  p_organization_id uuid,
  p_from timestamptz,
  p_to timestamptz
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
SET timezone = 'UTC'
AS $$
DECLARE
  v_f timestamptz := coalesce(p_from, now() - interval '30 days');
  v_t timestamptz := coalesce(p_to, now());
  v_result jsonb;
BEGIN
  IF p_organization_id IS NULL THEN
    RETURN jsonb_build_object('error', 'organization_required');
  END IF;
  IF v_f > v_t THEN
    RETURN jsonb_build_object('error', 'invalid_range', 'message', 'p_from must be <= p_to');
  END IF;

  SELECT _q.result INTO v_result
  FROM (
    WITH params AS (SELECT v_f AS f, v_t AS t),
    lead_range AS (
      SELECT l.* FROM public.leads_with_qualification l, params p
       WHERE l.organization_id = p_organization_id
         AND l.is_archived = false
         AND l.created_at >= p.f AND l.created_at <= p.t
    ),
    kpi AS (
      SELECT
        count(*)::int AS total_leads,
        count(*) FILTER (WHERE status = 'Qualified')::int AS qualified_leads,
        count(*) FILTER (WHERE status = 'New')::int AS new_leads,
        count(*) FILTER (WHERE ai_score_tier = 'Hot')::int AS hot_leads,
        count(*) FILTER (WHERE ai_score_tier = 'Warm')::int AS warm_leads,
        count(*) FILTER (WHERE ai_score_tier = 'Cold')::int AS cold_leads,
        count(*) FILTER (WHERE status = 'Converted')::int AS converted_leads
      FROM lead_range
    ),
    pending AS (
      SELECT count(*)::int AS n FROM approval_queue
       WHERE organization_id = p_organization_id AND status = 'pending'
    ),
    executed AS (
      SELECT count(*)::int AS n FROM approval_queue
       WHERE organization_id = p_organization_id AND status = 'executed'
    ),
    daily AS (
      SELECT d::date AS day,
        (SELECT count(*) FROM lead_range l WHERE l.created_at::date = d)::int AS inbound,
        (SELECT count(*) FROM public.lead_qualifications q
          JOIN public.leads l ON l.id=q.lead_id AND l.organization_id=q.organization_id AND NOT l.is_archived
          WHERE q.organization_id = p_organization_id
            AND q.status = 'completed'
            AND q.analyzed_at BETWEEN v_f AND v_t
            AND q.analyzed_at::date = d)::int AS qualified
      FROM generate_series(v_f::date, v_t::date, interval '1 day') AS d
    ),
    sources AS (
      SELECT lead_source, count(*)::int AS n FROM lead_range
       GROUP BY lead_source ORDER BY n DESC, lead_source
    ),
    pipeline AS (
      SELECT status, count(*)::int AS n FROM lead_range
       GROUP BY status ORDER BY n DESC, status
    )
    SELECT jsonb_build_object(
      'range', jsonb_build_object('from', v_f, 'to', v_t),
      'kpis', jsonb_build_object(
        'qualified_leads', (SELECT qualified_leads FROM kpi),
        'total_leads',       (SELECT total_leads   FROM kpi),
        'new_leads',         (SELECT new_leads     FROM kpi),
        'hot_leads',         (SELECT hot_leads     FROM kpi),
        'warm_leads',        (SELECT warm_leads    FROM kpi),
        'cold_leads',        (SELECT cold_leads    FROM kpi),
        'converted_leads',   (SELECT converted_leads FROM kpi),
        'conversion_rate',   CASE WHEN (SELECT total_leads FROM kpi) = 0 THEN 0
                                 ELSE round((SELECT converted_leads FROM kpi)::numeric
                                            / (SELECT total_leads FROM kpi), 4) END,
        'pending_approvals', (SELECT n FROM pending),
        'executed_followups',(SELECT n FROM executed)
      ),
      'daily', coalesce((
        SELECT jsonb_agg(jsonb_build_object('date', day, 'inbound', inbound, 'qualified', qualified) ORDER BY day)
        FROM daily), '[]'::jsonb),
      'sources', coalesce((
        SELECT jsonb_agg(jsonb_build_object('source', lead_source, 'count', n)) FROM sources), '[]'::jsonb),
      'pipeline', coalesce((
        SELECT jsonb_agg(jsonb_build_object('status', status, 'count', n)) FROM pipeline), '[]'::jsonb)
    ) AS result
  ) _q;
  RETURN v_result;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.analytics_overview(uuid,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_overview(uuid,timestamptz,timestamptz) TO service_role;
COMMIT;
