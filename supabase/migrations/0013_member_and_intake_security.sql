-- Requires 0012. All caller identities are supplied by the authenticated API.
BEGIN;
SET LOCAL lock_timeout='10s';

CREATE FUNCTION public.change_member_role(p_org uuid,p_actor uuid,p_target uuid,p_role text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  actor_role text;
  old_role text;
BEGIN
  IF p_role IS NULL OR p_role NOT IN ('Owner','Admin','Sales Representative') THEN
    RETURN jsonb_build_object('error','INVALID_ROLE');
  END IF;

  -- Serialize role decisions per organization, then re-read authorization under lock.
  PERFORM FROM public.organizations WHERE id=p_org FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','FORBIDDEN'); END IF;
  PERFORM FROM public.organization_members
    WHERE organization_id=p_org AND (role='Owner' OR user_id IN (p_actor,p_target))
    ORDER BY user_id FOR UPDATE;
  SELECT role INTO actor_role FROM public.organization_members
    WHERE organization_id=p_org AND user_id=p_actor;
  IF actor_role IS NULL OR actor_role NOT IN ('Owner','Admin') THEN
    RETURN jsonb_build_object('error','FORBIDDEN');
  END IF;
  SELECT role INTO old_role FROM public.organization_members
    WHERE organization_id=p_org AND user_id=p_target;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','NOT_FOUND'); END IF;
  IF actor_role<>'Owner' AND (old_role='Owner' OR p_role='Owner') THEN
    RETURN jsonb_build_object('error','FORBIDDEN');
  END IF;
  IF old_role='Owner' AND p_role<>'Owner' AND NOT EXISTS (
    SELECT FROM public.organization_members
    WHERE organization_id=p_org AND role='Owner' AND user_id<>p_target
  ) THEN RETURN jsonb_build_object('error','LAST_OWNER'); END IF;

  IF old_role<>p_role THEN
    UPDATE public.organization_members SET role=p_role WHERE organization_id=p_org AND user_id=p_target;
    INSERT INTO public.audit_logs(organization_id,user_id,action,entity_type,entity_id,details)
    VALUES(p_org,p_actor,'member.role_changed','organization_member',p_target::text,
           jsonb_build_object('previousRole',old_role,'role',p_role));
  END IF;
  RETURN jsonb_build_object('userId',p_target,'role',p_role);
END $$;

-- Keep insert for onboarding/invitations. The service must use the RPC for role changes.
REVOKE UPDATE,DELETE,TRUNCATE ON public.organization_members FROM service_role;
-- PostgreSQL requires an UPDATE privilege for the delivery engine's FOR SHARE.
-- Grant only the trigger-managed timestamp, never role, organization or user identity.
GRANT UPDATE(updated_at) ON public.organization_members TO service_role;

-- Route every validated submission through one RPC, including unknown destinations.
CREATE FUNCTION public.submit_public_lead(p_input jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  destination uuid;
  requested uuid := (p_input->>'organization_id')::uuid;
  slug_input text := p_input->>'organization_slug';
BEGIN
  IF btrim(coalesce(p_input->>'website',''))<>'' OR
     (requested IS NULL AND slug_input IS NULL) THEN RETURN; END IF;
  SELECT id INTO destination FROM public.organizations
    WHERE (requested IS NULL OR id=requested) AND (slug_input IS NULL OR slug=slug_input)
    FOR KEY SHARE;
  IF FOUND THEN PERFORM public.accept_public_lead(destination,p_input); END IF;
END $$;

REVOKE EXECUTE ON FUNCTION public.change_member_role(uuid,uuid,uuid,text),
  public.submit_public_lead(jsonb), public.is_approval_valid_for_execution(uuid),
  public.get_user_org_role(uuid), public.can_edit_lead(uuid), public.is_org_admin(uuid),
  public.is_org_member(uuid), public.is_org_owner(uuid)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.change_member_role(uuid,uuid,uuid,text),
  public.submit_public_lead(jsonb), public.is_approval_valid_for_execution(uuid),
  public.get_user_org_role(uuid), public.can_edit_lead(uuid), public.is_org_admin(uuid),
  public.is_org_member(uuid), public.is_org_owner(uuid)
  TO service_role;
COMMIT;
