BEGIN;
-- Both review decisions refer to the exact version viewed by the actor.
CREATE OR REPLACE FUNCTION public.transition_approval(p_approval_id uuid,p_org_id uuid,p_reviewer uuid,p_new_status text,
 p_notes text,p_expected_version uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a public.approval_queue; v uuid; response jsonb;
BEGIN
  SELECT * INTO a FROM public.approval_queue WHERE organization_id=p_org_id AND id=p_approval_id FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"ok":false,"error":"not_found"}'; END IF;
  IF p_new_status IN ('approved','rejected') THEN
    PERFORM FROM public.organization_members WHERE organization_id=p_org_id AND user_id=p_reviewer
      AND (p_new_status='rejected' OR role IN ('Admin','Owner')) FOR SHARE;
    IF NOT FOUND THEN RETURN '{"ok":false,"error":"forbidden"}'; END IF;
    SELECT review_version INTO v FROM public.follow_up_messages WHERE organization_id=p_org_id
      AND lead_id=a.lead_id AND id=a.message_id FOR UPDATE;
    IF v IS NULL OR p_expected_version IS DISTINCT FROM v THEN RETURN '{"ok":false,"error":"stale"}'; END IF;
  END IF;
  response:=public.transition_review_internal(p_approval_id,p_org_id,p_reviewer,p_new_status,p_notes);
  IF p_new_status='approved' AND response->>'ok'='true' THEN
    UPDATE public.approval_queue SET expires_at=clock_timestamp()+interval '30 days'
      WHERE id=a.id RETURNING * INTO a;
    response:=jsonb_set(response,'{approval}',to_jsonb(a));
  END IF;
  RETURN response;
END $$;


ALTER FUNCTION public.edit_draft(uuid,uuid,uuid,text,text) RENAME TO edit_draft_internal;
REVOKE ALL ON FUNCTION public.edit_draft_internal(uuid,uuid,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.edit_draft(p_approval_id uuid,p_org_id uuid,p_reviewer uuid,
 p_subject text,p_body text,p_expected_version uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a public.approval_queue; v uuid;
BEGIN
  SELECT * INTO a FROM public.approval_queue WHERE organization_id=p_org_id AND id=p_approval_id FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"ok":false,"error":"not_found"}'; END IF;
  PERFORM FROM public.organization_members WHERE organization_id=p_org_id AND user_id=p_reviewer FOR SHARE;
  IF NOT FOUND THEN RETURN '{"ok":false,"error":"forbidden"}'; END IF;
  SELECT review_version INTO v FROM public.follow_up_messages WHERE organization_id=p_org_id
    AND lead_id=a.lead_id AND id=a.message_id FOR UPDATE;
  IF v IS NULL OR p_expected_version IS DISTINCT FROM v THEN RETURN '{"ok":false,"error":"stale"}'; END IF;
  RETURN public.edit_draft_internal(p_approval_id,p_org_id,p_reviewer,p_subject,p_body);
END $$;
REVOKE ALL ON FUNCTION public.edit_draft(uuid,uuid,uuid,text,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.edit_draft(uuid,uuid,uuid,text,text,uuid) TO service_role;
COMMIT;
