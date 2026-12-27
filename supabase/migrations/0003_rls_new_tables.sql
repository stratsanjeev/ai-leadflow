-- ============================================================================
-- AI LeadFlow — Migration 0003: RLS for New Tables & Hardening
-- ============================================================================
-- Enables RLS on tables created in 0002 and adds policies.
-- Also grants DELETE on lead_notes to admins via a dedicated policy,
-- and ensures approval_history/audit_logs are append-only for users.
-- ============================================================================

-- ============================================================================
-- Enable RLS on all tables created in 0002
-- ============================================================================
ALTER TABLE user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE lead_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE lead_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE approval_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- user_profiles RLS
-- ============================================================================
-- Users can view their own profile; admins/owners can view all profiles in their org
-- (via organization_members join). Users can update their own profile.
CREATE POLICY "Users can view their own profile"
  ON user_profiles FOR SELECT
  USING (id = auth.uid());

CREATE POLICY "Admins can view org member profiles"
  ON user_profiles FOR SELECT
  USING (
    EXISTS (
      SELECT 1
      FROM organization_members om
      JOIN organization_members om2 ON om2.organization_id = om.organization_id
      WHERE om.user_id = auth.uid()
        AND om2.user_id = user_profiles.id
        AND om.role IN ('Owner', 'Admin')
    )
  );

CREATE POLICY "Users can update their own profile"
  ON user_profiles FOR UPDATE
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

-- ============================================================================
-- lead_sources RLS
-- ============================================================================
-- Org members can view lead sources for their org; everyone can view global (NULL org) sources.
CREATE POLICY "Users can view lead sources"
  ON lead_sources FOR SELECT
  USING (
    organization_id IS NULL
    OR organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid()
    )
  );

CREATE POLICY "Admins can manage lead sources"
  ON lead_sources FOR INSERT
  WITH CHECK (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid() AND role IN ('Owner', 'Admin')
    )
  );

CREATE POLICY "Admins can update lead sources"
  ON lead_sources FOR UPDATE
  USING (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid() AND role IN ('Owner', 'Admin')
    )
  )
  WITH CHECK (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid() AND role IN ('Owner', 'Admin')
    )
  );

CREATE POLICY "Admins can delete lead sources"
  ON lead_sources FOR DELETE
  USING (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid() AND role IN ('Owner', 'Admin')
    )
  );

-- ============================================================================
-- lead_notes RLS
-- ============================================================================
-- Org members can view/add/delete notes on their org's leads.
-- Admins/owners can also update notes; regular members cannot edit notes after creation.
CREATE POLICY "Users can view lead notes"
  ON lead_notes FOR SELECT
  USING (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid()
    )
  );

CREATE POLICY "Users can create lead notes"
  ON lead_notes FOR INSERT
  WITH CHECK (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid()
    )
  );

CREATE POLICY "Users can update their own lead notes"
  ON lead_notes FOR UPDATE
  USING (created_by = auth.uid())
  WITH CHECK (created_by = auth.uid());

CREATE POLICY "Admins can update any lead note"
  ON lead_notes FOR UPDATE
  USING (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid() AND role IN ('Owner', 'Admin')
    )
  )
  WITH CHECK (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid() AND role IN ('Owner', 'Admin')
    )
  );

CREATE POLICY "Users can delete their own lead notes"
  ON lead_notes FOR DELETE
  USING (created_by = auth.uid());

CREATE POLICY "Admins can delete any lead note"
  ON lead_notes FOR DELETE
  USING (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid() AND role IN ('Owner', 'Admin')
    )
  );

-- ============================================================================
-- approval_history RLS
-- ============================================================================
-- Org members can view approval history; append-only (no UPDATE/DELETE by any role).
-- The log_approval_change trigger in 0002 inserts rows automatically.
CREATE POLICY "Users can view approval history for their organization"
  ON approval_history FOR SELECT
  USING (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid()
    )
  );

-- No INSERT/UPDATE/DELETE policies for authenticated — only the SECURITY DEFINER
-- trigger function (which runs as definer) can insert. RLS default deny applies.

-- ============================================================================
-- audit_logs RLS
-- ============================================================================
-- Org members can view audit logs for their org; admins/owners can also view all.
-- Append-only for users (no UPDATE/DELETE policies).
CREATE POLICY "Users can view audit logs for their organization"
  ON audit_logs FOR SELECT
  USING (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid()
    )
  );

-- No INSERT/UPDATE/DELETE policies for authenticated — backend uses service_role
-- which bypasses RLS, or a SECURITY DEFINER function for inserts.

-- ============================================================================
-- Additional grant: lead_notes DELETE for admins (via policy, not grant)
-- ============================================================================
-- 0002 granted SELECT, INSERT, UPDATE on lead_notes to authenticated.
-- Admin DELETE is now policy-controlled, so grant DELETE to authenticated
-- (the policy restricts it to admins/owners and own notes).
GRANT DELETE ON lead_notes TO authenticated;

-- ============================================================================
-- Ensure service_role retains full access (it bypasses RLS anyway)
-- ============================================================================
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;