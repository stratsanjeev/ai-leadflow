-- Reuse execution IDs for queued deliveries. Legacy executions never become runnable.
BEGIN;
-- Supabase commonly installs pgcrypto in extensions. Keep the Phase 4 hash checks.
ALTER FUNCTION is_approval_valid_for_execution(uuid) SET search_path=public,extensions,pg_temp;
ALTER FUNCTION transition_approval(uuid,uuid,uuid,text,text) SET search_path=public,extensions,pg_temp;
ALTER FUNCTION edit_draft(uuid,uuid,uuid,text,text) SET search_path=public,extensions,pg_temp;
REVOKE EXECUTE ON FUNCTION analytics_overview(uuid,timestamptz,timestamptz)
  FROM PUBLIC,anon,authenticated;
ALTER TABLE follow_up_messages ADD COLUMN channel text CHECK(channel IN ('email','whatsapp')),
  ADD COLUMN recipient text;
ALTER TABLE approval_queue ADD COLUMN delivery_hash text;
ALTER TABLE automation_executions DROP CONSTRAINT chk_execution_status,
  ADD CONSTRAINT chk_execution_status CHECK(status IN
    ('pending','running','success','failed','cancelled','uncertain','skipped')),
  ADD COLUMN requested_by uuid,
  ADD COLUMN due_at timestamptz,
  ADD COLUMN scheduled_at timestamptz,
  ADD COLUMN schedule_zone text,
  ADD COLUMN attempt_count int NOT NULL DEFAULT 0 CHECK(attempt_count BETWEEN 0 AND 5),
  ADD COLUMN attempts jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN worker_id uuid,
  ADD COLUMN claim_token uuid,
  ADD COLUMN lease_until timestamptz,
  ADD COLUMN sending_at timestamptz,
  ADD COLUMN retryable boolean NOT NULL DEFAULT false,
  ADD COLUMN delivery_message_id uuid;
CREATE UNIQUE INDEX native_one_delivery ON automation_executions(delivery_message_id)
  WHERE delivery_message_id IS NOT NULL;
CREATE INDEX native_queue_due ON automation_executions(due_at,id) WHERE status='pending';
CREATE INDEX native_expired ON automation_executions(lease_until) WHERE status='running';
-- Backend exclusively controls review and delivery. No browser writes via PostgREST.
REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON approval_queue,follow_up_messages,automation_workflows,
  automation_executions FROM PUBLIC,anon,authenticated;
REVOKE SELECT ON automation_executions FROM PUBLIC,anon,authenticated;
REVOKE EXECUTE ON FUNCTION apply_execution_result(uuid,text,text,jsonb,text,int)
  FROM PUBLIC,anon,authenticated,service_role;
REVOKE EXECUTE ON FUNCTION transition_approval(uuid,uuid,uuid,text,text),
  edit_draft(uuid,uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION transition_approval(uuid,uuid,uuid,text,text),
  edit_draft(uuid,uuid,uuid,text,text) TO service_role;

CREATE FUNCTION delivery_fingerprint(m follow_up_messages) RETURNS text
LANGUAGE sql STABLE SET search_path=public,extensions,pg_temp AS $$
  SELECT encode(digest(jsonb_build_array(m.organization_id,m.lead_id,m.id,m.channel,
    m.recipient,m.subject,m.body,m.message_type)::text,'sha256'),'hex')
$$;

CREATE FUNCTION bind_review_delivery() RETURNS trigger LANGUAGE plpgsql
SET search_path=public,extensions,pg_temp AS $$
DECLARE m follow_up_messages;
BEGIN
  IF NEW.status='approved' AND OLD.status='pending' THEN
    SELECT * INTO STRICT m FROM follow_up_messages WHERE id=NEW.message_id
      AND organization_id=NEW.organization_id AND lead_id=NEW.lead_id FOR UPDATE;
    IF m.channel IS NULL THEN RAISE EXCEPTION 'Legacy draft requires review' USING ERRCODE='23514'; ELSE
      IF nullif(trim(m.recipient),'') IS NULL OR NOT EXISTS(
        SELECT FROM leads WHERE id=m.lead_id AND organization_id=m.organization_id AND NOT is_archived
          AND m.recipient=CASE m.channel WHEN 'email' THEN email ELSE phone END
      ) THEN RAISE EXCEPTION 'Stale delivery target' USING ERRCODE='23514'; END IF;
      NEW.delivery_hash := delivery_fingerprint(m);
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER bind_review BEFORE UPDATE OF status ON approval_queue
FOR EACH ROW EXECUTE FUNCTION bind_review_delivery();

-- Preserve the Phase 4 guard on creation, claiming and success. Allow an invalid
-- native job to be quarantined even after its approval has been revoked.
DROP TRIGGER trg_validate_execution_approval ON automation_executions;
CREATE TRIGGER trg_validate_execution_approval BEFORE INSERT ON automation_executions
FOR EACH ROW EXECUTE FUNCTION validate_execution_approval();
CREATE TRIGGER guard_execution_update BEFORE UPDATE ON automation_executions
FOR EACH ROW WHEN (OLD.delivery_message_id IS NULL OR NEW.status IN ('running','success'))
EXECUTE FUNCTION validate_execution_approval();

CREATE FUNCTION delivery_payload(org uuid, approval uuid, actor uuid) RETURNS jsonb
LANGUAGE sql VOLATILE SET search_path=public,extensions,pg_temp AS $$
  SELECT jsonb_build_object('messageId',m.id,'channel',m.channel,'recipient',m.recipient,
    'subject',m.subject,'body',m.body)
  FROM approval_queue a JOIN follow_up_messages m ON m.id=a.message_id
    AND m.organization_id=a.organization_id AND m.lead_id=a.lead_id
  JOIN leads l ON l.id=a.lead_id AND l.organization_id=a.organization_id
  JOIN organization_members r ON r.user_id=a.reviewed_by AND r.organization_id=org
  JOIN organization_members u ON u.user_id=actor AND u.organization_id=org
  WHERE a.id=approval AND a.organization_id=org AND m.status='approved' AND NOT l.is_archived
    AND r.role IN ('Admin','Owner') AND u.role IN ('Admin','Owner')
    AND is_approval_valid_for_execution(a.id) AND a.delivery_hash=delivery_fingerprint(m)
    AND NOT EXISTS (SELECT FROM automation_executions old JOIN approval_queue oa ON oa.id=old.approval_id
      WHERE oa.message_id=m.id AND old.delivery_message_id IS NULL)
    AND m.channel IS NOT NULL AND m.recipient=CASE m.channel WHEN 'email' THEN l.email ELSE l.phone END
    AND NOT EXISTS (SELECT FROM approval_queue newer WHERE newer.message_id=m.id
      AND newer.id<>a.id AND newer.created_at>=a.created_at)
  FOR SHARE OF a,m,l,r,u
$$;

CREATE FUNCTION queue_delivery(p_org uuid,p_actor uuid,p_approval uuid,p_key text,p_due timestamptz,p_zone text DEFAULT NULL)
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
  IF payload IS NULL OR p_due IN ('infinity','-infinity') THEN RETURN '{"error":"ineligible"}'; END IF;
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

CREATE FUNCTION manage_delivery(p_org uuid,p_actor uuid,p_id uuid,p_action text) RETURNS jsonb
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
  ELSIF p_action='retry' AND j.status='failed' AND j.retryable AND j.attempt_count<5
    AND delivery_payload(p_org,j.approval_id,p_actor) IS NOT NULL THEN
    UPDATE automation_executions SET status='pending',requested_by=p_actor,due_at=now(),
      completed_at=NULL,retryable=false,error_message=NULL WHERE id=j.id;
    RETURN jsonb_build_object('executionId',j.id,'status','pending');
  END IF;
  RETURN '{"error":"ineligible"}';
END $$;

DROP INDEX automation_executions_idem_key_unique;
CREATE UNIQUE INDEX automation_executions_idem_key_unique ON automation_executions
  (organization_id,idempotency_key) WHERE idempotency_key IS NOT NULL;

-- Three automatic attempts. Two further attempts require explicit operator action.
CREATE FUNCTION finish_delivery(p_id uuid,p_token uuid,p_outcome text,p_code text,p_reference text)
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
  IF target='pending' THEN
    next_due:=finished+make_interval(secs=>30*power(2,j.attempt_count-1)+random()*5);
  END IF;
  UPDATE automation_executions SET status=target,worker_id=NULL,lease_until=NULL,claim_token=NULL,
    sending_at=NULL,due_at=next_due,completed_at=CASE WHEN target<>'pending' THEN finished END,
    duration_ms=least(2147483647,extract(epoch FROM finished-started_at)*1000)::int,
    error_message=p_code,retryable=(target='failed' AND p_outcome IN ('transient','configuration') AND attempt_count<5),
    result=jsonb_build_object('outcome',p_outcome,'providerId',p_reference),
    attempts=attempts||jsonb_build_array(jsonb_build_object('number',attempt_count,'startedAt',started_at,
      'sendingAt',sending_at,'finishedAt',finished,'outcome',p_outcome,'code',p_code,'providerId',p_reference))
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

CREATE FUNCTION claim_delivery(p_worker uuid) RETURNS jsonb LANGUAGE plpgsql
SET search_path=public,extensions,pg_temp AS $$
DECLARE j automation_executions;
BEGIN
  IF p_worker IS NULL THEN RETURN NULL; END IF;
  FOR j IN SELECT * FROM automation_executions WHERE status='running' AND lease_until<=now()
    ORDER BY lease_until LIMIT 8 FOR UPDATE SKIP LOCKED LOOP
    PERFORM finish_delivery(j.id,j.claim_token,'expired',NULL,NULL);
  END LOOP;
  SELECT * INTO j FROM automation_executions WHERE status='pending' AND due_at<=now()
    AND delivery_message_id IS NOT NULL AND attempt_count<5 ORDER BY due_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF delivery_payload(j.organization_id,j.approval_id,j.requested_by) IS NULL THEN
    UPDATE automation_executions SET status='failed',completed_at=now(),error_message='approval_invalid',
      due_at=NULL,retryable=false WHERE id=j.id;
    RETURN NULL;
  END IF;
  UPDATE automation_executions SET status='running',worker_id=p_worker,claim_token=gen_random_uuid(),
    lease_until=clock_timestamp()+interval '90 seconds',started_at=clock_timestamp(),attempt_count=attempt_count+1
    WHERE id=j.id RETURNING * INTO j;
  RETURN jsonb_build_object('id',j.id,'token',j.claim_token);
END $$;

-- Only this one-shot transition releases a payload. A lost response is ambiguous.
CREATE FUNCTION begin_delivery(p_id uuid,p_token uuid) RETURNS jsonb LANGUAGE plpgsql
SET search_path=public,extensions,pg_temp AS $$
DECLARE j automation_executions; payload jsonb;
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
  UPDATE automation_executions SET sending_at=clock_timestamp(),lease_until=clock_timestamp()+interval '90 seconds'
    WHERE id=j.id;
  RETURN payload || jsonb_build_object('key','delivery:'||j.id);
END $$;

CREATE FUNCTION delivery_stats(p_org uuid) RETURNS jsonb LANGUAGE sql STABLE
SET search_path=public,pg_temp AS $$
  SELECT jsonb_build_object('total',count(*),'pending',count(*) FILTER(WHERE status='pending'),
    'running',count(*) FILTER(WHERE status='running'),'success',count(*) FILTER(WHERE status='success'),
    'failed',count(*) FILTER(WHERE status='failed'),'uncertain',count(*) FILTER(WHERE status='uncertain'),
    'cancelled',count(*) FILTER(WHERE status='cancelled'),'skipped',count(*) FILTER(WHERE status='skipped'),
    'overdue',count(*) FILTER(WHERE status='pending' AND due_at<now()))
  FROM automation_executions WHERE organization_id=p_org
$$;

DO $$
DECLARE f regprocedure;
BEGIN
  FOREACH f IN ARRAY ARRAY['delivery_fingerprint(follow_up_messages)','bind_review_delivery()',
    'delivery_payload(uuid,uuid,uuid)','queue_delivery(uuid,uuid,uuid,text,timestamptz,text)',
    'manage_delivery(uuid,uuid,uuid,text)','claim_delivery(uuid)','begin_delivery(uuid,uuid)',
    'finish_delivery(uuid,uuid,text,text,text)','delivery_stats(uuid)']::regprocedure[] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',f);
  END LOOP;
END $$;
COMMIT;
