-- 0009 and newer routines already resolve extensions.digest directly.
BEGIN;
DO $retire$
BEGIN
  IF obj_description(to_regprocedure('public.digest(text,text)'), 'pg_proc')
      = 'leadflow temporary 00051 pgcrypto bridge' THEN
    DROP FUNCTION public.digest(text,text) RESTRICT;
  END IF;
END
$retire$;
COMMIT;
