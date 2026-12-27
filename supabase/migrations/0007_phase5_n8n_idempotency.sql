-- Phase 5: n8n automation execution idempotency + atomic result application.
--
-- Adds:
--  * automation_executions.idempotency_key (client/API idempotency replay)
--  * DB-level idempotency / duplicate-execution protections:
--      - one ACTIVE (running|success) execution per approval (partial unique)
--      - one backend row per n8n execution (unique n8n_execution_id)
--      - unique idempotency_key (API replay)
--  * apply_execution_result RPC: atomically, idempotently applies an n8n callback
--    result to a RUNNING execution (running -> success|failure exactly once), and
--    on success syncs the approval+message to 'executed' (the trg_approval_history
--    trigger logs the approved->executed history). On failure the approval/message
--    stay 'approved' (retryable) and the execution is 'failed' with the error.
--    Re-applying a result (duplicate callback) is a no-op (applied=false).
--
-- The existing trg_validate_execution_approval trigger (0002) still guards every
-- automation_executions INSERT/UPDATE: the approval must be valid for execution
-- (approved + content match + not superseded) and same org. The DB approval guard
-- remains mandatory.

ALTER TABLE automation_executions ADD COLUMN IF NOT EXISTS idempotency_key text;

-- Pre-check: if EXISTING rows would violate any new unique constraint, abort with
-- a clear actionable message instead of a cryptic unique_violation. The migration
-- is transactional, so nothing is applied when this raises (safe re-run after
-- resolving duplicates). On a clean DB this passes and the indexes are created.
DO $$
DECLARE v_dup_active int; v_dup_n8n int; v_dup_idem int;
BEGIN
  SELECT count(*) INTO v_dup_active FROM (
    SELECT approval_id FROM automation_executions
     WHERE status IN ('running','success') AND approval_id IS NOT NULL
     GROUP BY approval_id HAVING count(*) > 1) t;
  SELECT count(*) INTO v_dup_n8n FROM (
    SELECT n8n_execution_id FROM automation_executions
     WHERE n8n_execution_id IS NOT NULL
     GROUP BY n8n_execution_id HAVING count(*) > 1) t;
  SELECT count(*) INTO v_dup_idem FROM (
    SELECT idempotency_key FROM automation_executions
     WHERE idempotency_key IS NOT NULL
     GROUP BY idempotency_key HAVING count(*) > 1) t;
  IF v_dup_active > 0 OR v_dup_n8n > 0 OR v_dup_idem > 0 THEN
    RAISE EXCEPTION USING MESSAGE = format(
      '0007 abort: existing automation_executions rows violate the new uniqueness constraints '
      '(active_per_approval=%s, n8n_id=%s, idempotency_key=%s). '
      'Resolve duplicates (keep the latest ACTIVE execution per approval, retire older ones, '
      'or delete test rows) then re-apply the migration.',
      v_dup_active, v_dup_n8n, v_dup_idem);
  END IF;
END $$;

-- One active (running|success) execution per approval: prevents duplicate dispatch.
CREATE UNIQUE INDEX IF NOT EXISTS automation_executions_active_unique
  ON automation_executions (approval_id)
  WHERE status IN ('running', 'success') AND approval_id IS NOT NULL;

-- One backend row per n8n execution (callback dedupe at the data layer).
CREATE UNIQUE INDEX IF NOT EXISTS automation_executions_n8n_id_unique
  ON automation_executions (n8n_execution_id)
  WHERE n8n_execution_id IS NOT NULL;

-- API/client idempotency replay.
CREATE UNIQUE INDEX IF NOT EXISTS automation_executions_idem_key_unique
  ON automation_executions (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- ---------------------------------------------------------------------------
-- apply_execution_result: apply an n8n callback result to a RUNNING execution,
-- exactly once (idempotent), syncing approval+message to 'executed' on success.
--   error codes: not_found | invalid_status | invalid_transition | invalid_result
-- Returns jsonb: { ok, applied, current_status?, execution_status, approval_status, message_status }
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION apply_execution_result(
  p_execution_id uuid,
  p_status text,               -- 'success' | 'failure'
  p_n8n_execution_id text,
  p_result jsonb,
  p_error text,
  p_duration_ms int
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_e automation_executions%ROWTYPE;
  v_count int;
  v_new_status text;
BEGIN
  IF p_status NOT IN ('success', 'failure') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_status');
  END IF;

  SELECT * INTO v_e FROM automation_executions WHERE id = p_execution_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  -- Idempotent: only a RUNNING execution may transition. A duplicate callback
  -- (already success/failure) is a no-op.
  IF v_e.status <> 'running' THEN
    RETURN jsonb_build_object('ok', true, 'applied', false, 'current_status', v_e.status,
      'execution_status', v_e.status, 'approval_status', (SELECT status FROM approval_queue WHERE id = v_e.approval_id),
      'message_status', (SELECT status FROM follow_up_messages WHERE id = (SELECT message_id FROM approval_queue WHERE id = v_e.approval_id)));
  END IF;

  v_new_status := CASE p_status WHEN 'success' THEN 'success' ELSE 'failed' END;

  UPDATE automation_executions
     SET status = v_new_status,
         n8n_execution_id = coalesce(p_n8n_execution_id, n8n_execution_id),
         result = CASE WHEN p_status = 'success' THEN p_result ELSE result END,
         error_message = CASE WHEN p_status = 'failure' THEN p_error ELSE error_message END,
         completed_at = now(),
         duration_ms = coalesce(p_duration_ms, duration_ms)
   WHERE id = v_e.id AND status = 'running';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count = 0 THEN
    -- lost a race / already terminal
    RETURN jsonb_build_object('ok', true, 'applied', false, 'current_status', v_e.status,
      'execution_status', v_e.status);
  END IF;

  IF p_status = 'success' THEN
    -- Sync approval + message to 'executed' (history logged by trg_approval_history).
    UPDATE approval_queue SET status = 'executed', updated_at = now()
     WHERE id = v_e.approval_id AND status = 'approved';
    UPDATE follow_up_messages m SET status = 'executed', updated_at = now()
     FROM approval_queue a
     WHERE a.id = v_e.approval_id AND m.id = a.message_id AND m.status = 'approved';
  END IF;
  -- On failure the approval/message remain 'approved' (retryable); no status change.

  RETURN jsonb_build_object('ok', true, 'applied', true, 'execution_status', v_new_status,
    'approval_status', (SELECT status FROM approval_queue WHERE id = v_e.approval_id),
    'message_status', (SELECT status FROM follow_up_messages WHERE id = (SELECT message_id FROM approval_queue WHERE id = v_e.approval_id)));
END;
$$;

-- ---------------------------------------------------------------------------
-- Exposure: backend (service_role) only.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION apply_execution_result(uuid, text, text, jsonb, text, int) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION apply_execution_result(uuid, text, text, jsonb, text, int) TO service_role;
  END IF;
END $$;
