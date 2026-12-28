-- Sorts between 0005 and 0006 in Supabase's version-string order.
-- 0006 validates its SQL body with public,pg_temp before 0009 adds extensions.
BEGIN;
DO $install$
BEGIN
  IF to_regprocedure('public.digest(text,text)') IS NULL
     AND to_regprocedure('extensions.digest(text,text)') IS NOT NULL
     AND to_regprocedure('public.transition_approval(uuid,uuid,uuid,text,text)') IS NULL THEN
    CREATE FUNCTION public.digest(text, text) RETURNS bytea
      LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path=pg_catalog,pg_temp
      AS 'SELECT extensions.digest($1,$2)';
    REVOKE ALL ON FUNCTION public.digest(text,text) FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.digest(text,text) TO service_role;
    COMMENT ON FUNCTION public.digest(text,text) IS 'leadflow temporary 00051 pgcrypto bridge';
  END IF;
END
$install$;
COMMIT;
