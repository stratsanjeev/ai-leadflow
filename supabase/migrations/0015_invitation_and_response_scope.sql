BEGIN;
SET LOCAL lock_timeout = '5s';

-- Existing-account invitations only. Bind the live grant to the membership
-- loaded by Express so removal followed by rejoining invalidates the request.
CREATE FUNCTION public.invite_member(p_org uuid,p_actor uuid,p_membership uuid,p_email text,p_role text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE target_id uuid;
BEGIN
  IF p_role IS NULL OR p_role NOT IN ('Admin','Sales Representative') THEN
    RETURN '{"error":"INVALID_ROLE"}';
  END IF;
  PERFORM 1 FROM public.organization_members
    WHERE id=p_membership AND organization_id=p_org AND user_id=p_actor
      AND role IN ('Owner','Admin') FOR SHARE;
  IF NOT FOUND THEN RETURN '{"error":"FORBIDDEN"}'; END IF;

  BEGIN
    SELECT id INTO STRICT target_id FROM auth.users
      WHERE lower(email)=lower(nullif(btrim(p_email),'')) FOR SHARE;
  EXCEPTION WHEN no_data_found OR too_many_rows THEN
    RETURN '{"error":"NOT_FOUND"}';
  END;

  INSERT INTO public.organization_members(organization_id,user_id,role)
    VALUES(p_org,target_id,p_role) ON CONFLICT (organization_id,user_id) DO NOTHING;
  IF NOT FOUND THEN RETURN '{"error":"ALREADY_MEMBER"}'; END IF;
  RETURN jsonb_build_object('userId',target_id,'role',p_role);
END $$;
REVOKE ALL ON FUNCTION public.invite_member(uuid,uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.invite_member(uuid,uuid,uuid,text,text) TO service_role;

-- Preserve existing aggregate calculations and bind identity at the SQL boundary.
ALTER FUNCTION public.analytics_overview(uuid,timestamptz,timestamptz) RENAME TO analytics_overview_internal;
ALTER FUNCTION public.delivery_stats(uuid) RENAME TO delivery_stats_internal;
REVOKE ALL ON FUNCTION public.analytics_overview_internal(uuid,timestamptz,timestamptz),
  public.delivery_stats_internal(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.analytics_overview(p_organization_id uuid,p_from timestamptz,p_to timestamptz)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET timezone='UTC' AS $$
  SELECT public.analytics_overview_internal(p_organization_id,p_from,p_to)
    || jsonb_build_object('organizationId',p_organization_id)
$$;
CREATE FUNCTION public.delivery_stats(p_org uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT public.delivery_stats_internal(p_org) || jsonb_build_object('organizationId',p_org)
$$;
REVOKE ALL ON FUNCTION public.analytics_overview(uuid,timestamptz,timestamptz),
  public.delivery_stats(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_overview(uuid,timestamptz,timestamptz),
  public.delivery_stats(uuid) TO service_role;
COMMIT;
