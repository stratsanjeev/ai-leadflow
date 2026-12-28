BEGIN;
CREATE TABLE public.outreach_suppressions (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  target text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, target)
);
ALTER TABLE public.outreach_suppressions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.outreach_suppressions FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.outreach_suppressions TO service_role;

CREATE FUNCTION public.suppress_lead(p_org uuid,p_lead uuid,p_actor uuid,p_expected timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE contact public.leads%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text,8010));
  PERFORM 1 FROM public.organization_members WHERE organization_id=p_org AND user_id=p_actor
    AND role IN ('Admin','Owner') FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO contact FROM public.leads
    WHERE organization_id=p_org AND id=p_lead AND updated_at=p_expected FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.outreach_suppressions(organization_id,target)
    SELECT p_org,t FROM unnest(ARRAY['lead:'||p_lead::text,
      'email:'||nullif(lower(btrim(contact.email)),''),
      'whatsapp:'||nullif(regexp_replace(contact.phone,'[^0-9]','','g'),'')]) t
    WHERE t IS NOT NULL ON CONFLICT DO NOTHING;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.suppress_lead(uuid,uuid,uuid,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.suppress_lead(uuid,uuid,uuid,timestamptz) TO service_role;

-- Keep all approval and fingerprint checks. Serialize admission with tenant opt-outs.
CREATE OR REPLACE FUNCTION delivery_payload(org uuid, approval uuid, actor uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path=public,extensions,pg_temp AS $$
DECLARE payload jsonb;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended(org::text,8010));
  SELECT jsonb_build_object('organizationId',org,'messageId',m.id,'channel',m.channel,'recipient',m.recipient,
    'subject',m.subject,'body',m.body)
  INTO payload FROM approval_queue a JOIN follow_up_messages m ON m.id=a.message_id
    AND m.organization_id=a.organization_id AND m.lead_id=a.lead_id
  JOIN leads l ON l.id=a.lead_id AND l.organization_id=a.organization_id
  JOIN organization_members r ON r.user_id=a.reviewed_by AND r.organization_id=org
  JOIN organization_members u ON u.user_id=actor AND u.organization_id=org
  WHERE a.id=approval AND a.organization_id=org AND m.status='approved' AND NOT l.is_archived
    AND r.role IN ('Admin','Owner') AND u.role IN ('Admin','Owner')
    AND a.revoked_at IS NULL AND a.expires_at>clock_timestamp()
    AND is_approval_valid_for_execution(a.id) AND a.delivery_hash=delivery_fingerprint(m)
    AND NOT EXISTS (SELECT FROM automation_executions old JOIN approval_queue oa ON oa.id=old.approval_id
      WHERE oa.message_id=m.id AND old.delivery_message_id IS NULL)
    AND m.channel IS NOT NULL AND m.recipient=CASE m.channel WHEN 'email' THEN l.email ELSE l.phone END
    AND NOT EXISTS (SELECT FROM approval_queue newer WHERE newer.message_id=m.id
      AND newer.id<>a.id AND newer.created_at>=a.created_at)
    AND NOT EXISTS (SELECT FROM public.outreach_suppressions s WHERE s.organization_id=org
      AND s.target IN ('lead:'||m.lead_id::text, CASE m.channel WHEN 'email'
        THEN 'email:'||lower(btrim(m.recipient))
        ELSE 'whatsapp:'||regexp_replace(m.recipient,'[^0-9]','','g') END))
  FOR SHARE OF a,m,l,r,u;
  RETURN payload;
END;
$$;
COMMIT;
