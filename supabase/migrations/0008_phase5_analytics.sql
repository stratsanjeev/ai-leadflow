-- Phase 5: analytics aggregation API.
--
-- Adds analytics_overview(p_organization_id, p_from, p_to) -> jsonb: real
-- organization-scoped, date-range aggregates over leads / lead_qualifications /
-- approval_queue. The route passes the CALLER'S MEMBERSHIP org (never a
-- client-supplied org) and an explicit [from, to] range, so the RPC cannot be
-- used to read another organization. All lead KPIs/series/breakdowns are scoped
-- to p_organization_id and the date range; pending/executed approval counts are
-- current/lifetime snapshots for that organization.
--
-- SECURITY DEFINER with a pinned search_path (no search_path injection), and
-- execute granted to service_role only (the backend uses the service-role key);
-- PUBLIC/authenticated/anon cannot call it directly. Clients reach the data only
-- through the API route, which enforces membership + tenant isolation.

CREATE OR REPLACE FUNCTION analytics_overview(
  p_organization_id uuid,
  p_from timestamptz,
  p_to timestamptz
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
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
      SELECT l.* FROM leads l, params p
       WHERE l.organization_id = p_organization_id
         AND l.is_archived = false
         AND l.created_at >= p.f AND l.created_at <= p.t
    ),
    kpi AS (
      SELECT
        count(*)::int AS total_leads,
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
        (SELECT count(*) FROM lead_qualifications q
          WHERE q.organization_id = p_organization_id
            AND q.status = 'completed'
            AND q.analyzed_at IS NOT NULL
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

-- ---------------------------------------------------------------------------
-- Exposure: backend (service_role) only. Not callable by anon/authenticated
-- directly (they reach data via the API route, which enforces membership).
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION analytics_overview(uuid, timestamptz, timestamptz) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION analytics_overview(uuid, timestamptz, timestamptz) TO service_role;
  END IF;
END $$;
