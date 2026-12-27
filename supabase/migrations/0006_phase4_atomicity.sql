-- Phase 4 SECURITY & STATE-CONSISTENCY AUDIT: atomic, locked transitions + content-aware execution guard.
--
-- Problems fixed by this migration (relative to 0001-0005):
--  * approve/reject/edit were read-check-write in the app with no row lock, so concurrent
--    transitions could double-write history / race. The RPCs below lock the approval row
--    (FOR UPDATE) and perform the transition + message update atomically.
--  * approve/reject wrote approval_history BOTH via the service insert AND via the
--    trg_approval_history trigger -> duplicate history rows in real Postgres. The RPCs no
--    longer insert history; the single trg_approval_history trigger remains the one source.
--  * is_approval_valid_for_execution did not verify content integrity: an approval whose
--    message content was changed after approval (status still 'approved') was execution-
--    eligible. It now recomputes the message content hash and requires it to equal the
--    approval's content_hash (so the exact approved version is what executes).
--  * The service no longer needs to compute/compare the hash (the RPC does it under lock).
--
-- pgcrypto provides digest() for SHA-256, matching the Node crypto hash used at write time:
--   sha256( (subject ?? '') || '\n' || body )  as lowercase hex.
--
-- The RPCs are SECURITY DEFINER but perform authorization INSIDE (membership + role), and
-- EXECUTE is granted only to service_role (the backend), never to PUBLIC/authenticated.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- Strengthened execution guard: approval must be approved, reviewed, the message
-- approved/executed, the CURRENT message content must still equal the approval's
-- content_hash (content not changed/tampered since review), and no newer pending/
-- rejected approval may supersede it.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION is_approval_valid_for_execution(p_approval_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM approval_queue a
    JOIN follow_up_messages m ON m.id = a.message_id
    WHERE a.id = p_approval_id
      AND a.status = 'approved'
      AND a.reviewed_at IS NOT NULL
      AND a.content_hash IS NOT NULL
      AND m.status IN ('approved', 'executed')
      AND encode(digest(coalesce(m.subject, '') || E'\n' || m.body, 'sha256'), 'hex') = a.content_hash
      AND NOT EXISTS (
        SELECT 1
        FROM approval_queue a2
        WHERE a2.message_id = a.message_id
          AND a2.status IN ('pending', 'rejected')
          AND a2.created_at > a.created_at
      )
  );
$$;

-- ---------------------------------------------------------------------------
-- transition_approval: atomic approve/reject under a row lock.
--   * locks the approval (FOR UPDATE) -> serializes concurrent transitions on it
--   * authorization inside: reviewer must be a member; approve requires Admin/Owner; reject any member
--   * stale check under lock: current message content hash must equal the reviewed content_hash
--   * updates the approval AND the message atomically
--   * does NOT insert history (trg_approval_history logs it once)
-- Returns jsonb: { ok:true, approval, message } or { ok:false, error, current_status? }
--   error codes: not_found | forbidden | invalid_state | stale
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION transition_approval(
  p_approval_id uuid, p_org_id uuid, p_reviewer uuid, p_new_status text, p_notes text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_a approval_queue%ROWTYPE;
  v_m follow_up_messages%ROWTYPE;
  v_role text;
  v_hash text;
  v_count int;
BEGIN
  IF p_new_status NOT IN ('approved', 'rejected') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_status');
  END IF;

  SELECT * INTO v_a FROM approval_queue
   WHERE id = p_approval_id AND organization_id = p_org_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  SELECT role INTO v_role FROM organization_members
   WHERE organization_id = p_org_id AND user_id = p_reviewer;
  IF v_role IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_new_status = 'approved' AND v_role NOT IN ('Admin', 'Owner') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF v_a.status <> 'pending' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_state', 'current_status', v_a.status);
  END IF;

  SELECT * INTO v_m FROM follow_up_messages
   WHERE id = v_a.message_id AND organization_id = p_org_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  v_hash := encode(digest(coalesce(v_m.subject, '') || E'\n' || v_m.body, 'sha256'), 'hex');
  IF v_a.content_hash IS DISTINCT FROM v_hash THEN
    RETURN jsonb_build_object('ok', false, 'error', 'stale');
  END IF;

  UPDATE approval_queue
     SET status = p_new_status, reviewed_by = p_reviewer, reviewed_at = now(),
         review_notes = p_notes, updated_at = now()
   WHERE id = v_a.id AND organization_id = p_org_id AND status = 'pending';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_state');
  END IF;

  UPDATE follow_up_messages
     SET status = p_new_status, updated_at = now()
   WHERE id = v_m.id AND organization_id = p_org_id;

  -- history logged by trg_approval_history (AFTER UPDATE OF status) -- single source
  SELECT * INTO v_a FROM approval_queue WHERE id = v_a.id;
  SELECT * INTO v_m FROM follow_up_messages WHERE id = v_m.id;
  RETURN jsonb_build_object('ok', true, 'approval', to_jsonb(v_a), 'message', to_jsonb(v_m));
END;
$$;

-- ---------------------------------------------------------------------------
-- edit_draft: atomic edit of a PENDING draft under a row lock. Resolves null
-- subject/body from the current message, validates, authorizes (admin/owner OR
-- creator OR lead assignee), updates the message and re-syncs the approval
-- content_hash to the exact new content. Returns { ok, content_hash } or an error.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION edit_draft(
  p_approval_id uuid, p_org_id uuid, p_reviewer uuid, p_subject text, p_body text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_a approval_queue%ROWTYPE;
  v_m follow_up_messages%ROWTYPE;
  v_lead leads%ROWTYPE;
  v_role text;
  v_new_subject text;
  v_new_body text;
  v_hash text;
BEGIN
  SELECT * INTO v_a FROM approval_queue
   WHERE id = p_approval_id AND organization_id = p_org_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF v_a.status <> 'pending' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_state', 'current_status', v_a.status);
  END IF;

  SELECT * INTO v_m FROM follow_up_messages
   WHERE id = v_a.message_id AND organization_id = p_org_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  SELECT * INTO v_lead FROM leads WHERE id = v_a.lead_id AND organization_id = p_org_id;

  SELECT role INTO v_role FROM organization_members
   WHERE organization_id = p_org_id AND user_id = p_reviewer;
  IF v_role IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF v_role NOT IN ('Admin', 'Owner')
     AND v_m.created_by IS DISTINCT FROM p_reviewer
     AND (v_lead.assigned_to IS DISTINCT FROM p_reviewer) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  v_new_subject := coalesce(p_subject, v_m.subject);
  v_new_body := coalesce(p_body, v_m.body);
  IF v_new_body IS NULL OR btrim(v_new_body) = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_body');
  END IF;

  v_hash := encode(digest(coalesce(v_new_subject, '') || E'\n' || v_new_body, 'sha256'), 'hex');

  UPDATE follow_up_messages
     SET subject = v_new_subject, body = v_new_body,
         edited_by = p_reviewer, edited_at = now(), updated_at = now()
   WHERE id = v_m.id AND organization_id = p_org_id;
  UPDATE approval_queue
     SET content_hash = v_hash, updated_at = now()
   WHERE id = v_a.id AND organization_id = p_org_id;

  SELECT * INTO v_a FROM approval_queue WHERE id = v_a.id;
  SELECT * INTO v_m FROM follow_up_messages WHERE id = v_m.id;
  RETURN jsonb_build_object('ok', true, 'content_hash', v_hash, 'approval', to_jsonb(v_a), 'message', to_jsonb(v_m));
END;
$$;

-- ---------------------------------------------------------------------------
-- Exposure: backend (service_role) only. Never PUBLIC/authenticated.
-- (service_role exists on Supabase; locally it may not, so grant conditionally.)
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION transition_approval(uuid, uuid, uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION edit_draft(uuid, uuid, uuid, text, text) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION transition_approval(uuid, uuid, uuid, text, text) TO service_role;
    GRANT EXECUTE ON FUNCTION edit_draft(uuid, uuid, uuid, text, text) TO service_role;
  END IF;
END $$;
