-- Deploy with old workers drained. All changes, including tenant validation, roll back together.
BEGIN;
SET LOCAL lock_timeout='10s';
ALTER TABLE leads ADD UNIQUE(organization_id,id);
ALTER TABLE follow_up_messages ADD UNIQUE(organization_id,id),
  ADD UNIQUE(organization_id,lead_id,id),
  ADD FOREIGN KEY(organization_id,lead_id) REFERENCES leads(organization_id,id) ON DELETE CASCADE,
  ADD COLUMN review_version uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE approval_queue ADD UNIQUE(organization_id,id),
  ADD UNIQUE(organization_id,id,message_id),
  ADD UNIQUE(organization_id,id,lead_id,message_id),
  ADD FOREIGN KEY(organization_id,lead_id,message_id)
    REFERENCES follow_up_messages(organization_id,lead_id,id) ON DELETE CASCADE,
  ADD COLUMN expires_at timestamptz, ADD COLUMN revoked_at timestamptz,
  ADD COLUMN revoked_by uuid;
ALTER TABLE approval_history ADD FOREIGN KEY(organization_id,approval_id,lead_id,message_id)
  REFERENCES approval_queue(organization_id,id,lead_id,message_id) ON DELETE CASCADE;
ALTER TABLE automation_workflows ADD UNIQUE(organization_id,id);
ALTER TABLE automation_executions ADD UNIQUE(organization_id,id),
  ADD FOREIGN KEY(organization_id,workflow_id) REFERENCES automation_workflows(organization_id,id) ON DELETE CASCADE,
  ADD FOREIGN KEY(organization_id,approval_id) REFERENCES approval_queue(organization_id,id) DEFERRABLE INITIALLY DEFERRED,
  ADD FOREIGN KEY(organization_id,approval_id,delivery_message_id)
    REFERENCES approval_queue(organization_id,id,message_id) DEFERRABLE INITIALLY DEFERRED,
  ADD FOREIGN KEY(organization_id,delivery_message_id)
    REFERENCES follow_up_messages(organization_id,id) DEFERRABLE INITIALLY DEFERRED,
  ADD FOREIGN KEY(requested_by) REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN authorization_hash text, ADD COLUMN authorization_until timestamptz,
  ADD COLUMN retry_after timestamptz;
-- Existing approvals lack proof of the displayed version. Fail closed (NULL expiry).
CREATE FUNCTION rotate_review_version() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  NEW.review_version:=gen_random_uuid();
  RETURN NEW;
END $$;
CREATE TRIGGER rotate_review BEFORE UPDATE OF subject,body,recipient,channel,message_type,organization_id,lead_id
 ON follow_up_messages FOR EACH ROW EXECUTE FUNCTION rotate_review_version();

-- Keep the original locked transition and permissions behind a version-checked entry point.
ALTER FUNCTION transition_approval(uuid,uuid,uuid,text,text) RENAME TO transition_review_internal;
REVOKE ALL ON FUNCTION transition_review_internal(uuid,uuid,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION transition_approval(p_approval_id uuid,p_org_id uuid,p_reviewer uuid,p_new_status text,
 p_notes text,p_expected_version uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a public.approval_queue; v uuid; response jsonb;
BEGIN
  SELECT * INTO a FROM public.approval_queue WHERE organization_id=p_org_id AND id=p_approval_id FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"ok":false,"error":"not_found"}'; END IF;
  IF p_new_status='approved' THEN
    PERFORM FROM public.organization_members WHERE organization_id=p_org_id AND user_id=p_reviewer
      AND role IN ('Admin','Owner') FOR SHARE;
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

-- Job lock precedes approval lock, matching the worker. A send already authorized cannot be recalled.
CREATE FUNCTION revoke_delivery(p_org uuid,p_actor uuid,p_approval uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE j automation_executions; a approval_queue;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text,0));
  SELECT * INTO j FROM automation_executions WHERE organization_id=p_org AND approval_id=p_approval
    AND delivery_message_id IS NOT NULL FOR UPDATE;
  SELECT * INTO a FROM approval_queue WHERE organization_id=p_org AND id=p_approval FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"error":"missing"}'; END IF;
  PERFORM FROM organization_members WHERE organization_id=p_org AND user_id=p_actor AND role IN ('Admin','Owner') FOR SHARE;
  IF NOT FOUND THEN RETURN '{"error":"forbidden"}'; END IF;
  IF a.status<>'approved' OR a.revoked_at IS NOT NULL OR j.sending_at IS NOT NULL OR j.status='uncertain'
    THEN RETURN '{"error":"ineligible"}'; END IF;
  UPDATE approval_queue SET revoked_at=clock_timestamp(),revoked_by=p_actor WHERE id=a.id;
  UPDATE automation_executions SET status='cancelled',completed_at=clock_timestamp(),due_at=NULL,
    claim_token=NULL,worker_id=NULL,lease_until=NULL,retryable=false,error_message='approval_revoked'
    WHERE id=j.id AND status IN ('running','pending','failed');
  INSERT INTO lead_activities(organization_id,lead_id,activity_type,description,created_by)
    VALUES(p_org,a.lead_id,'approval_revoked','Delivery approval revoked',p_actor);
  RETURN '{"revoked":true}';
END $$;

-- Historical uncertain outcomes stay immutable. Record the operator decision once, separately.
CREATE TABLE delivery_reconciliations(
  organization_id uuid NOT NULL, execution_id uuid PRIMARY KEY,
  actor_id uuid NOT NULL, resolved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  decision text NOT NULL CHECK(decision IN ('accepted','not_accepted')),
  evidence_ref text NOT NULL CHECK(evidence_ref ~ '^[a-zA-Z0-9_.:-]{4,128}$'),
  FOREIGN KEY(organization_id,execution_id) REFERENCES automation_executions(organization_id,id)
);
ALTER TABLE delivery_reconciliations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON delivery_reconciliations FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON delivery_reconciliations TO service_role;
CREATE FUNCTION reconcile_delivery(p_org uuid,p_actor uuid,p_id uuid,p_decision text,p_evidence text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE j public.automation_executions;
BEGIN
  SELECT * INTO j FROM public.automation_executions WHERE organization_id=p_org AND id=p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"error":"missing"}'; END IF;
  PERFORM FROM public.organization_members WHERE organization_id=p_org AND user_id=p_actor
    AND role IN ('Admin','Owner') FOR SHARE;
  IF NOT FOUND THEN RETURN '{"error":"forbidden"}'; END IF;
  IF j.status<>'uncertain' OR EXISTS(SELECT FROM public.delivery_reconciliations WHERE execution_id=j.id)
    THEN RETURN '{"error":"ineligible"}'; END IF;
  INSERT INTO public.delivery_reconciliations(organization_id,execution_id,actor_id,decision,evidence_ref)
    VALUES(p_org,j.id,p_actor,p_decision,p_evidence);
  UPDATE public.automation_executions SET result=coalesce(result,'{}')||
    jsonb_build_object('reconciliation',p_decision,'resolvedBy',p_actor,'resolvedAt',clock_timestamp())
    WHERE id=j.id;
  RETURN jsonb_build_object('executionId',j.id,'status','uncertain');
END $$;

CREATE OR REPLACE FUNCTION delivery_payload(org uuid, approval uuid, actor uuid) RETURNS jsonb
LANGUAGE sql VOLATILE SET search_path=public,extensions,pg_temp AS $$
  SELECT jsonb_build_object('organizationId',org,'messageId',m.id,'channel',m.channel,'recipient',m.recipient,
    'subject',m.subject,'body',m.body)
  FROM approval_queue a JOIN follow_up_messages m ON m.id=a.message_id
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
  FOR SHARE OF a,m,l,r,u
$$;

CREATE OR REPLACE FUNCTION queue_delivery(p_org uuid,p_actor uuid,p_approval uuid,p_key text,p_due timestamptz,p_zone text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SET search_path=public,extensions,pg_temp AS $$
DECLARE j automation_executions; w uuid; payload jsonb;
BEGIN
  IF NOT EXISTS(SELECT FROM organization_members WHERE organization_id=p_org AND user_id=p_actor
    AND role IN ('Admin','Owner')) THEN RETURN '{"error":"forbidden"}'; END IF;
  -- Serialize workflow creation and idempotency decisions within one tenant.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_org::text,0));
  SELECT * INTO j FROM automation_executions WHERE organization_id=p_org
    AND (approval_id=p_approval OR idempotency_key=p_key)
    ORDER BY (idempotency_key=p_key) DESC NULLS LAST LIMIT 1;
  IF FOUND THEN
    IF j.approval_id IS DISTINCT FROM p_approval OR j.delivery_message_id IS NULL
      OR (p_key IS NOT NULL AND p_key IS DISTINCT FROM j.idempotency_key)
      OR p_zone IS DISTINCT FROM j.schedule_zone OR p_due IS DISTINCT FROM j.scheduled_at THEN RETURN '{"error":"conflict"}'; END IF;
    RETURN jsonb_build_object('executionId',j.id,'status',j.status,'replayed',true);
  END IF;
  payload:=delivery_payload(p_org,p_approval,p_actor);
  IF p_zone IS NOT NULL AND (p_due IS NULL OR NOT EXISTS(
    SELECT FROM pg_timezone_names WHERE name=p_zone)) THEN RETURN '{"error":"invalid_zone"}'; END IF;
  IF payload IS NULL THEN RETURN '{"error":"ineligible"}'; END IF;
  IF NOT EXISTS(SELECT FROM approval_queue WHERE id=p_approval AND expires_at>coalesce(p_due,clock_timestamp()))
    THEN RETURN '{"error":"expired"}'; END IF;
  IF p_due IN ('infinity','-infinity') THEN RETURN '{"error":"ineligible"}'; END IF;
  SELECT id INTO w FROM automation_workflows WHERE organization_id=p_org
    AND workflow_type='Approved Follow-up' ORDER BY is_active DESC,created_at LIMIT 1;
  IF w IS NULL THEN
    INSERT INTO automation_workflows(organization_id,name,workflow_type)
      VALUES(p_org,'Approved delivery','Approved Follow-up') RETURNING id INTO w;
  ELSIF NOT EXISTS(SELECT FROM automation_workflows WHERE id=w AND is_active) THEN
    RETURN '{"error":"inactive"}';
  END IF;
  INSERT INTO automation_executions(organization_id,workflow_id,approval_id,status,idempotency_key,
    requested_by,due_at,scheduled_at,schedule_zone,delivery_message_id)
    VALUES(p_org,w,p_approval,'pending',p_key,p_actor,coalesce(p_due,now()),p_due,p_zone,(payload->>'messageId')::uuid)
    RETURNING * INTO j;
  RETURN jsonb_build_object('executionId',j.id,'status',j.status,'replayed',false);
EXCEPTION WHEN unique_violation THEN RETURN '{"error":"conflict"}';
END $$;

CREATE OR REPLACE FUNCTION manage_delivery(p_org uuid,p_actor uuid,p_id uuid,p_action text) RETURNS jsonb
LANGUAGE plpgsql SET search_path=public,extensions,pg_temp AS $$
DECLARE j automation_executions;
BEGIN
  IF NOT EXISTS(SELECT FROM organization_members WHERE organization_id=p_org AND user_id=p_actor
    AND role IN ('Admin','Owner')) THEN RETURN '{"error":"forbidden"}'; END IF;
  SELECT * INTO j FROM automation_executions WHERE id=p_id AND organization_id=p_org
    AND delivery_message_id IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"error":"missing"}'; END IF;
  IF p_action='cancel' AND j.status='pending' THEN
    UPDATE automation_executions SET status='cancelled',completed_at=now(),retryable=false WHERE id=j.id;
    RETURN jsonb_build_object('executionId',j.id,'status','cancelled');
  ELSIF p_action='retry' AND j.status='failed' AND j.retryable AND (j.retry_after IS NULL OR j.retry_after<=clock_timestamp()) AND j.attempt_count<5
    AND delivery_payload(p_org,j.approval_id,p_actor) IS NOT NULL THEN
    UPDATE automation_executions SET status='pending',requested_by=p_actor,due_at=now(),
      completed_at=NULL,retryable=false,error_message=NULL WHERE id=j.id;
    RETURN jsonb_build_object('executionId',j.id,'status','pending');
  END IF;
  RETURN '{"error":"ineligible"}';
END $$;

DROP FUNCTION finish_delivery(uuid,uuid,text,text,text);
CREATE FUNCTION finish_delivery(p_id uuid,p_token uuid,p_outcome text,p_code text,p_reference text,p_wait int DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SET search_path=public,extensions,pg_temp AS $$
DECLARE j automation_executions; target text; finished timestamptz; next_due timestamptz;
BEGIN
  SELECT * INTO j FROM automation_executions WHERE id=p_id AND claim_token=p_token
    AND status='running' FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  finished:=clock_timestamp();
  IF p_outcome='expired' THEN
    IF j.lease_until>finished THEN RETURN false; END IF;
    p_outcome:=CASE WHEN j.sending_at IS NULL THEN 'transient' ELSE 'uncertain' END;
    p_code:='lease_expired';
  ELSIF j.lease_until<=finished OR p_outcome IS NULL OR p_outcome NOT IN
    ('accepted','transient','permanent','uncertain','blocked','configuration') THEN RETURN false;
  ELSIF j.sending_at IS NULL AND p_outcome<>'blocked' THEN RETURN false;
  END IF;
  IF p_outcome='accepted' AND (nullif(p_reference,'') IS NULL OR
    delivery_payload(j.organization_id,j.approval_id,j.requested_by) IS NULL) THEN
    p_outcome:='uncertain'; p_code:='requires_reconciliation';
  END IF;
  target:=CASE WHEN p_outcome='accepted' THEN 'success'
    WHEN p_outcome='uncertain' THEN 'uncertain'
    WHEN p_outcome='transient' AND j.attempt_count<3 THEN 'pending' ELSE 'failed' END;
  IF p_outcome IN ('transient','configuration') AND p_wait>0 THEN
    j.retry_after:=finished+make_interval(secs=>p_wait);
  ELSE j.retry_after:=NULL;
  END IF;
  IF target='pending' THEN
    next_due:=finished+make_interval(secs=>30*power(2,j.attempt_count-1)+random()*5);
  END IF;
  UPDATE automation_executions SET status=target,retry_after=j.retry_after,worker_id=NULL,lease_until=NULL,claim_token=NULL,
    sending_at=NULL,due_at=CASE WHEN target='pending' THEN greatest(next_due,j.retry_after) END,completed_at=CASE WHEN target<>'pending' THEN finished END,
    duration_ms=least(2147483647,extract(epoch FROM finished-started_at)*1000)::int,
    error_message=p_code,retryable=(target='failed' AND p_outcome IN ('transient','configuration') AND attempt_count<5),
    result=jsonb_build_object('outcome',p_outcome,'providerId',p_reference),
    attempts=attempts||jsonb_build_array(jsonb_build_object('number',attempt_count,'startedAt',started_at,
      'sendingAt',sending_at,'authorizationHash',authorization_hash,'finishedAt',finished,'outcome',p_outcome,'code',p_code,'providerId',p_reference))
    WHERE id=j.id;
  IF target='success' THEN
    UPDATE approval_queue SET status='executed' WHERE id=j.approval_id AND organization_id=j.organization_id
      AND status='approved' AND message_id=j.delivery_message_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Approval changed'; END IF;
    UPDATE follow_up_messages SET status='executed' WHERE id=j.delivery_message_id
      AND organization_id=j.organization_id AND status='approved';
    IF NOT FOUND THEN RAISE EXCEPTION 'Message changed'; END IF;
  END IF;
  INSERT INTO lead_activities(organization_id,lead_id,activity_type,description,metadata)
    SELECT j.organization_id,lead_id,CASE WHEN target='success' THEN 'message_executed' ELSE 'automation_failed' END,
      'Delivery attempt: '||p_outcome,jsonb_build_object('executionId',j.id,'attempt',j.attempt_count)
    FROM approval_queue WHERE id=j.approval_id AND organization_id=j.organization_id;
  RETURN true;
END $$;

DROP FUNCTION claim_delivery(uuid);
CREATE FUNCTION claim_delivery(p_worker uuid,p_org uuid,p_channels text[]) RETURNS jsonb LANGUAGE plpgsql
SET search_path=public,extensions,pg_temp AS $$
DECLARE j automation_executions;
BEGIN
  IF p_worker IS NULL THEN RETURN NULL; END IF;
  FOR j IN SELECT * FROM automation_executions WHERE organization_id=p_org AND status='running' AND lease_until<=now()
    ORDER BY lease_until LIMIT 8 FOR UPDATE SKIP LOCKED LOOP
    PERFORM finish_delivery(j.id,j.claim_token,'expired',NULL,NULL);
  END LOOP;
  SELECT * INTO j FROM automation_executions WHERE organization_id=p_org AND status='pending' AND due_at<=now()
    AND EXISTS(SELECT FROM follow_up_messages m WHERE m.organization_id=p_org
      AND m.id=automation_executions.delivery_message_id AND (m.channel=ANY(p_channels) OR m.channel IS NULL OR
        NOT EXISTS(SELECT FROM approval_queue a WHERE a.id=automation_executions.approval_id
          AND a.organization_id=p_org AND a.delivery_hash=delivery_fingerprint(m)
          AND a.expires_at>now() AND a.revoked_at IS NULL)))
    AND delivery_message_id IS NOT NULL AND attempt_count<5 ORDER BY due_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF delivery_payload(j.organization_id,j.approval_id,j.requested_by) IS NULL THEN
    UPDATE automation_executions SET status='failed',completed_at=now(),error_message='approval_invalid',
      due_at=NULL,retryable=false,attempts=attempts||jsonb_build_array(jsonb_build_object(
        'number',attempt_count,'startedAt',clock_timestamp(),'sendingAt',NULL,'finishedAt',clock_timestamp(),
        'outcome','blocked','code','approval_invalid','providerId',NULL)) WHERE id=j.id;
    INSERT INTO lead_activities(organization_id,lead_id,activity_type,description,metadata)
      SELECT p_org,lead_id,'automation_failed','Preflight rejected',jsonb_build_object('executionId',j.id)
      FROM follow_up_messages WHERE id=j.delivery_message_id AND organization_id=p_org;
    RETURN NULL;
  END IF;
  UPDATE automation_executions SET status='running',worker_id=p_worker,claim_token=gen_random_uuid(),
    lease_until=clock_timestamp()+interval '90 seconds',started_at=clock_timestamp(),attempt_count=attempt_count+1
    WHERE id=j.id RETURNING * INTO j;
  RETURN jsonb_build_object('id',j.id,'token',j.claim_token);
END $$;

CREATE OR REPLACE FUNCTION begin_delivery(p_id uuid,p_token uuid) RETURNS jsonb LANGUAGE plpgsql
SET search_path=public,extensions,pg_temp AS $$
DECLARE j automation_executions; payload jsonb; cutoff timestamptz; fingerprint text;
BEGIN
  SELECT * INTO j FROM automation_executions WHERE id=p_id AND claim_token=p_token
    AND status='running' AND sending_at IS NULL FOR UPDATE;
  IF NOT FOUND OR j.lease_until<=clock_timestamp() THEN RETURN NULL; END IF;
  payload:=delivery_payload(j.organization_id,j.approval_id,j.requested_by);
  IF (payload->>'messageId')::uuid IS DISTINCT FROM j.delivery_message_id OR NOT EXISTS(
    SELECT FROM automation_workflows WHERE id=j.workflow_id AND organization_id=j.organization_id
      AND is_active AND workflow_type='Approved Follow-up' FOR SHARE) THEN
    PERFORM finish_delivery(j.id,p_token,'blocked','approval_invalid',NULL);
    RETURN NULL;
  END IF;
  IF j.lease_until<=clock_timestamp() THEN RETURN NULL; END IF;
  -- The locked transition is the point of no return. Authorize only the exact payload read above.
  SELECT expires_at,delivery_hash INTO cutoff,fingerprint FROM approval_queue
    WHERE id=j.approval_id AND organization_id=j.organization_id AND revoked_at IS NULL;
  IF cutoff IS NULL OR cutoff<=clock_timestamp()+interval '5 seconds' THEN
    PERFORM finish_delivery(j.id,p_token,'blocked','approval_expired',NULL);
    RETURN NULL;
  END IF;
  UPDATE automation_executions SET sending_at=clock_timestamp(),lease_until=clock_timestamp()+interval '90 seconds',
    authorization_hash=fingerprint,authorization_until=clock_timestamp()+interval '5 seconds'
    WHERE id=j.id;
  RETURN payload || jsonb_build_object('key','delivery:'||j.id,'validForMs',5000);
END $$;

CREATE INDEX native_tenant_due ON automation_executions(organization_id,due_at,id) WHERE status='pending';
DO $$
DECLARE f regprocedure;
BEGIN
  FOREACH f IN ARRAY ARRAY['transition_approval(uuid,uuid,uuid,text,text,uuid)',
    'claim_delivery(uuid,uuid,text[])','finish_delivery(uuid,uuid,text,text,text,int)',
    'reconcile_delivery(uuid,uuid,uuid,text,text)','revoke_delivery(uuid,uuid,uuid)']::regprocedure[] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',f);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION rotate_review_version() FROM PUBLIC,anon,authenticated;
COMMIT;
