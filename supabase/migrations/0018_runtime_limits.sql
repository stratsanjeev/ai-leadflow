BEGIN;
SET LOCAL lock_timeout='5s';
-- Fixed cardinality. Slot collisions conservatively share the same allowance.
CREATE TABLE public.runtime_limits (
 slot int PRIMARY KEY CHECK(slot BETWEEN 0 AND 1025),
 bucket bigint NOT NULL, used int NOT NULL, last_tick bigint NOT NULL DEFAULT 0
);
ALTER TABLE public.runtime_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.runtime_limits FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.allow_intake(p_ip text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,pg_temp AS $$
DECLARE minute_no bigint:=floor(extract(epoch from clock_timestamp())/60);
  k int; n int;
BEGIN
 IF p_ip IS NULL OR length(p_ip)>64 THEN RETURN false; END IF;
 k:=1+(hashtext(p_ip)&1023);
 INSERT INTO public.runtime_limits AS t(slot,bucket,used) VALUES(k,minute_no,1)
 ON CONFLICT(slot) DO UPDATE SET bucket=excluded.bucket,
 used=CASE WHEN t.bucket=excluded.bucket THEN t.used+1 ELSE 1 END
 WHERE t.bucket<>excluded.bucket OR t.used<10 RETURNING used INTO n;
 IF n IS NULL THEN RETURN false; END IF;
 INSERT INTO public.runtime_limits AS t(slot,bucket,used) VALUES(0,minute_no,1)
 ON CONFLICT(slot) DO UPDATE SET bucket=excluded.bucket,
 used=CASE WHEN t.bucket=excluded.bucket THEN t.used+1 ELSE 1 END
 WHERE t.bucket<>excluded.bucket OR t.used<60 RETURNING used INTO n;
 RETURN n IS NOT NULL;
END $$;

-- Single sender deployment. Reject replay even across cold starts.
CREATE FUNCTION public.admit_dispatch(p_tick bigint) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF p_tick IS NULL OR abs(extract(epoch from clock_timestamp())-p_tick)>60 THEN RETURN false; END IF;
 INSERT INTO public.runtime_limits AS t(slot,bucket,used,last_tick) VALUES(1025,0,0,p_tick)
 ON CONFLICT(slot) DO UPDATE SET last_tick=excluded.last_tick WHERE t.last_tick<excluded.last_tick;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.allow_intake(text),public.admit_dispatch(bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.allow_intake(text),public.admit_dispatch(bigint) TO service_role;
COMMIT;
