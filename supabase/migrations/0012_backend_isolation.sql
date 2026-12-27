-- PostgreSQL 15+, after 0011. Tenant data is served by the authenticated API.
BEGIN;
SET LOCAL lock_timeout='10s';
REVOKE ALL ON public.organizations, public.organization_members, public.leads,
 public.lead_qualifications, public.leads_with_qualification, public.lead_activities,
 public.lead_notes, public.lead_sources, public.approval_queue, public.approval_history,
 public.follow_up_messages, public.automation_workflows, public.automation_executions,
 public.integration_configs, public.audit_logs, public.user_profiles
 FROM PUBLIC,anon,authenticated;

-- Pre-upgrade results have no verifiable revision. Keep them untrusted until refreshed.
ALTER TABLE public.leads ADD COLUMN qualification_revision uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE public.lead_qualifications ADD COLUMN input_revision uuid;
CREATE FUNCTION public.track_qualification_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF (NEW.full_name,NEW.email,NEW.phone,NEW.company,NEW.lead_source,NEW.interested_service,
      NEW.enquiry_message,NEW.created_at,NEW.organization_id,NEW.id) IS DISTINCT FROM
     (OLD.full_name,OLD.email,OLD.phone,OLD.company,OLD.lead_source,OLD.interested_service,
      OLD.enquiry_message,OLD.created_at,OLD.organization_id,OLD.id) THEN
    NEW.qualification_revision := gen_random_uuid();
  ELSE
    NEW.qualification_revision := OLD.qualification_revision;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER qualification_revision BEFORE UPDATE ON public.leads
 FOR EACH ROW EXECUTE FUNCTION public.track_qualification_revision();

CREATE TABLE public.qualification_claims (
 organization_id uuid NOT NULL, lead_id uuid NOT NULL, revision uuid NOT NULL,
 actor uuid NOT NULL, token uuid NOT NULL, expires_at timestamptz NOT NULL,
 PRIMARY KEY(organization_id,lead_id),
 FOREIGN KEY(organization_id,lead_id) REFERENCES public.leads(organization_id,id) ON DELETE CASCADE
);
ALTER TABLE public.qualification_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.qualification_claims FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.claim_qualification(p_org uuid,p_lead uuid,p_actor uuid,p_revision uuid,p_force boolean)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE ticket uuid;
BEGIN
  PERFORM FROM public.organization_members WHERE organization_id=p_org AND user_id=p_actor FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM FROM public.leads WHERE organization_id=p_org AND id=p_lead
    AND qualification_revision=p_revision FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF NOT p_force AND EXISTS (SELECT FROM public.lead_qualifications WHERE organization_id=p_org
    AND lead_id=p_lead AND input_revision=p_revision AND status='completed') THEN RETURN NULL; END IF;
  INSERT INTO public.qualification_claims AS c VALUES
    (p_org,p_lead,p_revision,p_actor,gen_random_uuid(),clock_timestamp()+interval '5 minutes')
  ON CONFLICT(organization_id,lead_id) DO UPDATE SET
    actor=excluded.actor,revision=excluded.revision, token=excluded.token, expires_at=excluded.expires_at
  WHERE c.revision<>excluded.revision OR c.expires_at<=clock_timestamp()
  RETURNING token INTO ticket;
  RETURN ticket;
END $$;

-- A null payload releases only this caller's ticket. Never hold locks during AI calls.
CREATE FUNCTION public.finish_qualification(p_org uuid,p_lead uuid,p_actor uuid,p_token uuid,p_result jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE rev uuid; saved public.lead_qualifications; score integer;
BEGIN
  IF p_result IS NULL THEN
    DELETE FROM public.qualification_claims WHERE organization_id=p_org AND lead_id=p_lead AND actor=p_actor AND token=p_token;
    RETURN NULL;
  END IF;
  PERFORM FROM public.organization_members WHERE organization_id=p_org AND user_id=p_actor FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT qualification_revision INTO rev FROM public.leads WHERE organization_id=p_org AND id=p_lead FOR UPDATE;
  DELETE FROM public.qualification_claims WHERE organization_id=p_org AND lead_id=p_lead
    AND actor=p_actor AND token=p_token AND revision=rev AND expires_at>clock_timestamp();
  IF NOT FOUND THEN RETURN NULL; END IF;
  score:=(p_result->>'ai_score')::integer;
  INSERT INTO public.lead_qualifications(organization_id,lead_id,input_revision,ai_score,ai_score_tier,
    customer_intent,qualification_summary,reasoning,score_breakdown,status,provider,model,input_fingerprint,analyzed_at)
  VALUES(p_org,p_lead,rev,score,CASE WHEN score>=80 THEN 'Hot' WHEN score>=50 THEN 'Warm' ELSE 'Cold' END,
    p_result->>'customer_intent',p_result->>'qualification_summary',p_result->>'reasoning',
    p_result->'score_breakdown','completed',p_result->>'provider',p_result->>'model',
    p_result->>'input_fingerprint',clock_timestamp())
  ON CONFLICT(organization_id,lead_id) DO UPDATE SET
    input_revision=excluded.input_revision, ai_score=excluded.ai_score, ai_score_tier=excluded.ai_score_tier,
    customer_intent=excluded.customer_intent, qualification_summary=excluded.qualification_summary,
    reasoning=excluded.reasoning,score_breakdown=excluded.score_breakdown,status='completed',
    provider=excluded.provider,model=excluded.model,input_fingerprint=excluded.input_fingerprint,
    analyzed_at=excluded.analyzed_at RETURNING * INTO saved;
  RETURN to_jsonb(saved);
END $$;

-- Serialize only submissions for the same normalized address and tenant.
CREATE INDEX leads_intake_lookup ON public.leads(organization_id,lower(btrim(email)),created_at DESC);
CREATE FUNCTION public.accept_public_lead(p_org uuid,p_input jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE addr text:=lower(btrim(p_input->>'email')); new_id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text||':'||addr,0));
  PERFORM FROM public.organizations WHERE id=p_org FOR KEY SHARE;
  IF NOT FOUND THEN RETURN; END IF;
  IF EXISTS(SELECT FROM public.leads WHERE organization_id=p_org AND lower(btrim(email))=addr
            AND created_at>=clock_timestamp()-interval '24 hours') THEN RETURN; END IF;
  INSERT INTO public.leads(organization_id,full_name,email,phone,company,lead_source,
    interested_service,enquiry_message,status,priority,is_archived)
  VALUES(p_org,p_input->>'full_name',addr,p_input->>'phone',p_input->>'company','Website Form',
    p_input->>'interested_service',p_input->>'message','New','Normal',false) RETURNING id INTO new_id;
  INSERT INTO public.lead_activities(organization_id,lead_id,activity_type,description,metadata)
  VALUES(p_org,new_id,'created','Lead created via website intake','{"lead_source":"Website Form"}');
END $$;
REVOKE ALL ON FUNCTION public.track_qualification_revision(),public.claim_qualification(uuid,uuid,uuid,uuid,boolean),
 public.finish_qualification(uuid,uuid,uuid,uuid,jsonb),public.accept_public_lead(uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_qualification(uuid,uuid,uuid,uuid,boolean),
 public.finish_qualification(uuid,uuid,uuid,uuid,jsonb),public.accept_public_lead(uuid,jsonb) TO service_role;

REVOKE ALL ON public.lead_qualifications FROM service_role;
GRANT SELECT ON public.lead_qualifications TO service_role;

CREATE OR REPLACE VIEW public.leads_with_qualification WITH (security_invoker=true) AS
SELECT l.id,l.organization_id,l.full_name,l.email,l.phone,l.company,l.lead_source,
       l.interested_service,l.enquiry_message,l.assigned_to,l.status,l.priority,
       q.ai_score,q.ai_score_tier,l.is_archived,l.created_at,l.updated_at
FROM public.leads l
LEFT JOIN public.lead_qualifications q
  ON q.organization_id=l.organization_id AND q.lead_id=l.id AND q.status='completed' AND q.input_revision=l.qualification_revision;
REVOKE ALL ON public.leads_with_qualification FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.leads_with_qualification TO service_role;

CREATE OR REPLACE FUNCTION public.analytics_overview(
  p_organization_id uuid,
  p_from timestamptz,
  p_to timestamptz
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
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
  IF NOT isfinite(v_f) OR NOT isfinite(v_t) OR v_t > v_f + interval '366 days' THEN
    RETURN jsonb_build_object('error','invalid_range','message','Maximum analytics range is 366 days');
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
      SELECT count(*)::int AS n FROM public.approval_queue
       WHERE organization_id = p_organization_id AND status = 'pending'
    ),
    executed AS (
      SELECT count(*)::int AS n FROM public.approval_queue
       WHERE organization_id = p_organization_id AND status = 'executed'
    ),
    daily AS (
      SELECT d::date AS day,
        (SELECT count(*) FROM lead_range l WHERE l.created_at::date = d)::int AS inbound,
        (SELECT count(*) FROM public.lead_qualifications q
          JOIN public.leads l ON l.id=q.lead_id AND l.organization_id=q.organization_id AND NOT l.is_archived
          WHERE q.organization_id = p_organization_id
            AND q.status = 'completed' AND q.input_revision=l.qualification_revision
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
