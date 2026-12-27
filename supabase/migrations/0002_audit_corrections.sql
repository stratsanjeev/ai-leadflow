-- ============================================================================
-- AI LeadFlow — Migration 0002: Audit Corrections & Additional Entities
-- ============================================================================
-- Adds missing entities required by the project plan:
--   user_profiles, lead_sources, lead_notes, approval_history, audit_logs
--
-- Also adds:
--   - Approval enforcement triggers (message edit invalidation, execution guard)
--   - Immutable lead_activities (no UPDATE/DELETE by non-admins)
--   - Fixed organizations INSERT policy (no WITH CHECK (true))
--   - Helper function hardening (search_path)
--   - Integration credential documentation
-- ============================================================================

-- ============================================================================
-- Helper: hardened security-definer function with safe search_path
-- ============================================================================
CREATE OR REPLACE FUNCTION get_user_org_role(p_org_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role TEXT;
BEGIN
  SELECT role INTO v_role
  FROM organization_members
  WHERE organization_id = p_org_id
    AND user_id = auth.uid()
  LIMIT 1;
  RETURN v_role;
END;
$$;

-- ============================================================================
-- Helper: check if user can edit leads (Owner, Admin, or assigned Sales Rep)
-- ============================================================================
CREATE OR REPLACE FUNCTION can_edit_lead(p_lead_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org_id UUID;
  v_assigned_to UUID;
  v_role TEXT;
BEGIN
  SELECT organization_id, assigned_to INTO v_org_id, v_assigned_to
  FROM leads WHERE id = p_lead_id;

  IF v_org_id IS NULL THEN
    RETURN FALSE;
  END IF;

  v_role := get_user_org_role(v_org_id);

  IF v_role IN ('Owner', 'Admin') THEN
    RETURN TRUE;
  END IF;

  IF v_role = 'Sales Representative' AND v_assigned_to = auth.uid() THEN
    RETURN TRUE;
  END IF;

  RETURN FALSE;
END;
$$;

-- ============================================================================
-- Helper: check if an approval is valid for execution
-- ============================================================================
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
    JOIN leads l ON l.id = a.lead_id
    WHERE a.id = p_approval_id
      AND a.status = 'approved'
      AND a.reviewed_at IS NOT NULL
      AND m.status IN ('approved', 'executed')
      AND NOT EXISTS (
        SELECT 1
        FROM approval_queue a2
        WHERE a2.message_id = a.message_id
          AND a2.status IN ('pending', 'rejected')
          AND a2.created_at > a.created_at
      )
  );
$$;

-- ============================================================================
-- TABLE: user_profiles
-- ============================================================================
-- Extends Supabase Auth users with application-specific profile data.
-- One row per auth user; organization membership is tracked separately
-- in organization_members (a user may belong to multiple orgs).
CREATE TABLE user_profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name TEXT,
  avatar_url TEXT,
  timezone TEXT NOT NULL DEFAULT 'UTC',
  locale TEXT NOT NULL DEFAULT 'en-US',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_user_profiles_updated_at
  BEFORE UPDATE ON user_profiles
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================================
-- TABLE: lead_sources
-- ============================================================================
-- Lookup table for lead source values. Referenced by leads.lead_source_id.
CREATE TABLE lead_sources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_lead_source_name UNIQUE (name, organization_id)
);

CREATE INDEX idx_lead_sources_org ON lead_sources (organization_id);

-- Seed common lead sources (org-agnostic, organization_id NULL means global)
INSERT INTO lead_sources (name, is_default) VALUES
  ('Website Form', TRUE),
  ('Manual Entry', FALSE),
  ('Referral', FALSE),
  ('Cold Outreach', FALSE),
  ('Event', FALSE),
  ('Other', FALSE)
ON CONFLICT DO NOTHING;

-- ============================================================================
-- TABLE: lead_notes
-- ============================================================================
-- Internal free-form notes on leads. Distinct from lead_activities:
-- lead_activities is an immutable timeline of system/user events;
-- lead_notes is editable/deletable user content.
CREATE TABLE lead_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_lead_notes_lead ON lead_notes (lead_id);
CREATE INDEX idx_lead_notes_org ON lead_notes (organization_id);
CREATE TRIGGER trg_lead_notes_updated_at
  BEFORE UPDATE ON lead_notes
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================================
-- TABLE: approval_history
-- ============================================================================
-- Immutable audit trail of every approval status change.
CREATE TABLE approval_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  approval_id UUID NOT NULL REFERENCES approval_queue(id) ON DELETE CASCADE,
  lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  message_id UUID NOT NULL REFERENCES follow_up_messages(id) ON DELETE CASCADE,
  old_status TEXT,
  new_status TEXT NOT NULL,
  changed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  change_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_approval_history_status CHECK (new_status IN (
    'pending', 'approved', 'rejected', 'executed', 'failed'
  ))
);

CREATE INDEX idx_approval_history_approval ON approval_history (approval_id);
CREATE INDEX idx_approval_history_org ON approval_history (organization_id);
CREATE INDEX idx_approval_history_created_at ON approval_history (created_at DESC);

-- ============================================================================
-- TABLE: audit_logs
-- ============================================================================
-- General system audit log for security and compliance tracking.
CREATE TABLE audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID REFERENCES organizations(id) ON DELETE SET NULL,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  details JSONB,
  ip_address INET,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_audit_logs_org ON audit_logs (organization_id);
CREATE INDEX idx_audit_logs_user ON audit_logs (user_id);
CREATE INDEX idx_audit_logs_created_at ON audit_logs (created_at DESC);

-- ============================================================================
-- APPROVAL ENFORCEMENT: Triggers
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Trigger: log approval status changes to approval_history
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION log_approval_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status THEN
    INSERT INTO approval_history (
      organization_id, approval_id, lead_id, message_id,
      old_status, new_status, changed_by, change_notes
    ) VALUES (
      NEW.organization_id, NEW.id, NEW.lead_id, NEW.message_id,
      OLD.status, NEW.status, NEW.reviewed_by, NEW.review_notes
    );
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_approval_history
  AFTER UPDATE OF status ON approval_queue
  FOR EACH ROW EXECUTE FUNCTION log_approval_change();

-- ---------------------------------------------------------------------------
-- Trigger: prevent editing an approved message (invalidates approval)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION prevent_approved_message_edit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_approved BOOLEAN;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM approval_queue
    WHERE message_id = NEW.id AND status = 'approved'
  ) INTO v_approved;

  IF v_approved THEN
    IF OLD.body IS DISTINCT FROM NEW.body
       OR OLD.subject IS DISTINCT FROM NEW.subject
       OR OLD.message_type IS DISTINCT FROM NEW.message_type THEN
      RAISE EXCEPTION
        'Message % has been approved; edits would invalidate approval. Create a new message or reject the existing approval first.',
        NEW.id
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_prevent_approved_message_edit
  BEFORE UPDATE ON follow_up_messages
  FOR EACH ROW EXECUTE FUNCTION prevent_approved_message_edit();

-- ---------------------------------------------------------------------------
-- Trigger: guard automation_executions — only allow execution when
-- the referenced approval is valid (approved, same org/lead/message, not
-- invalidated by a newer rejection)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION validate_execution_approval()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.approval_id IS NOT NULL THEN
    IF NOT is_approval_valid_for_execution(NEW.approval_id) THEN
      RAISE EXCEPTION
        'Automation execution rejected: approval % is not valid for execution (must be approved, same org/lead/message, not superseded by rejection).',
        NEW.approval_id
        USING ERRCODE = 'check_violation';
    END IF;

    -- Verify the execution belongs to the same organization as the approval
    IF NEW.organization_id IS DISTINCT FROM (
      SELECT organization_id FROM approval_queue WHERE id = NEW.approval_id
    ) THEN
      RAISE EXCEPTION
        'Automation execution organization mismatch with approval %',
        NEW.approval_id
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_validate_execution_approval
  BEFORE INSERT OR UPDATE ON automation_executions
  FOR EACH ROW EXECUTE FUNCTION validate_execution_approval();

-- ---------------------------------------------------------------------------
-- Trigger: make lead_activities immutable (no UPDATE for anyone)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION prevent_activity_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'lead_activities is immutable; insert new activity rows instead'
    USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER trg_prevent_activity_update
  BEFORE UPDATE ON lead_activities
  FOR EACH ROW EXECUTE FUNCTION prevent_activity_update();

-- ============================================================================
-- RLS CORRECTIONS
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Fix: organizations INSERT policy — remove WITH CHECK (true)
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Owners can create organizations" ON organizations;

CREATE POLICY "Users can create organizations"
  ON organizations FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM organization_members
      WHERE organization_id = id
        AND user_id = auth.uid()
        AND role IN ('Owner', 'Admin')
    )
  );

-- ---------------------------------------------------------------------------
-- Fix: lead_activities — remove DELETE for non-admins (already admin-only
-- but ensure no UPDATE path exists; the immutability trigger handles this)
-- ---------------------------------------------------------------------------
-- lead_activities already has no UPDATE policy, so default deny for UPDATE
-- when RLS is enabled. The trigger adds defense in depth.

-- ---------------------------------------------------------------------------
-- Fix: integration_configs — add explicit column-level protections
-- (config JSONB may contain credentials; note for backend encryption)
-- ---------------------------------------------------------------------------
-- No schema change needed here; see integration security notes below.

-- ============================================================================
-- GRANTS — tighten (remove anon on sensitive tables)
-- ============================================================================
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON organizations TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON organization_members TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON leads TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON lead_qualifications TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON follow_up_messages TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON approval_queue TO authenticated;
GRANT SELECT, INSERT ON lead_activities TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON automation_workflows TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON automation_executions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON integration_configs TO authenticated;
GRANT SELECT, INSERT, UPDATE ON user_profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE ON lead_notes TO authenticated;
GRANT SELECT ON lead_sources TO authenticated;
GRANT SELECT ON approval_history TO authenticated;
GRANT SELECT ON audit_logs TO authenticated;

GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO authenticated, service_role;

-- ============================================================================
-- INTEGRATION SECURITY NOTES (documentation)
-- ============================================================================
-- integration_configs.config JSONB may contain API keys, webhook secrets,
-- SMTP credentials, etc. No encryption is implemented at the database level
-- in this migration. The backend MUST:
--   1. Encrypt credentials at rest (application-level or via a secrets manager)
--   2. Never return credential fields to the frontend
--   3. Use Supabase service_role only server-side (never in frontend bundle)
-- A future migration may add a separate `integration_secrets` table with
-- encrypted values or integration with an external secrets manager.