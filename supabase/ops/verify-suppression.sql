-- Run on an empty test queue only. Synthetic rows roll back inside the DO block.
DO $probe$
DECLARE t uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); l uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); v uuid; j jsonb; k jsonb;
BEGIN
IF EXISTS(SELECT FROM public.automation_executions) THEN RAISE EXCEPTION 'queue not empty'; END IF;
BEGIN
INSERT INTO auth.users(id,email) VALUES(a,a::text||'@example.invalid');
INSERT INTO public.organizations(id,name,slug) VALUES(t,'Phase eight rollback fixture',t::text);
INSERT INTO public.organization_members(organization_id,user_id,role) VALUES(t,a,'Owner');
INSERT INTO public.leads(id,organization_id,full_name,email,company) VALUES(l,t,'Test','test@example.invalid','Test');
INSERT INTO public.follow_up_messages(id,organization_id,lead_id,message_type,subject,body,channel,recipient) VALUES(m,t,l,'Follow-up','Subject','Text','email','test@example.invalid') RETURNING review_version INTO v;
INSERT INTO public.approval_queue(id,organization_id,lead_id,message_id,content_hash) VALUES(p,t,l,m,encode(extensions.digest(E'Subject\nText','sha256'),'hex'));
SET LOCAL ROLE service_role;
IF (public.transition_approval(p,t,a,'approved',null,v)->>'ok') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'approve'; END IF;
PERFORM public.queue_delivery(t,a,p,p::text,null,null);
IF (public.queue_delivery(t,a,p,p::text,null,null)->>'replayed') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'replay'; END IF;
IF public.claim_delivery(gen_random_uuid(),gen_random_uuid(),ARRAY['email']) IS NOT NULL THEN RAISE EXCEPTION 'tenant'; END IF;
j:=public.claim_delivery(gen_random_uuid(),t,ARRAY['email']);
IF j IS NULL OR public.claim_delivery(gen_random_uuid(),t,ARRAY['email']) IS NOT NULL THEN RAISE EXCEPTION 'claim'; END IF;
IF public.suppress_lead(t,l,gen_random_uuid(),(SELECT updated_at FROM public.leads WHERE id=l)) OR public.suppress_lead(t,l,a,now()-interval '1 hour') THEN RAISE EXCEPTION 'access'; END IF;
IF NOT public.suppress_lead(t,l,a,(SELECT updated_at FROM public.leads WHERE id=l)) THEN RAISE EXCEPTION 'suppress'; END IF;
IF public.begin_delivery((j->>'id')::uuid,(j->>'token')::uuid) IS NOT NULL THEN RAISE EXCEPTION 'submission'; END IF;
RAISE EXCEPTION USING ERRCODE='Z8011';
EXCEPTION WHEN SQLSTATE 'Z8011' THEN NULL; END;
IF EXISTS(SELECT FROM auth.users WHERE id=a) OR EXISTS(SELECT FROM public.organizations WHERE id=t) THEN RAISE EXCEPTION 'rollback'; END IF;
END $probe$;
