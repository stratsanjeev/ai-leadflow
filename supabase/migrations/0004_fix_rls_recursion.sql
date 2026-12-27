-- ============================================================================
-- AI LeadFlow — Migration 0004: Fix RLS Infinite Recursion on organization_members
-- ============================================================================
-- The 0001 policies subselect from organization_members directly, which causes
-- infinite recursion because organization_members has its own RLS policy that
-- also subselects from organization_members.
--
-- Fix: add SECURITY DEFINER helper functions and rewrite policies to use them.
-- ============================================================================

-- ============================================================================
-- SECURITY DEFINER helper functions (bypass RLS on organization_members)
-- ============================================================================
CREATE OR REPLACE FUNCTION is_org_member(p_org_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM organization_members
    WHERE organization_id = p_org_id AND user_id = auth.uid()
  );
$$;

CREATE OR REPLACE FUNCTION is_org_admin(p_org_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM organization_members
    WHERE organization_id = p_org_id
      AND user_id = auth.uid()
      AND role IN ('Owner', 'Admin')
  );
$$;

CREATE OR REPLACE FUNCTION is_org_owner(p_org_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM organization_members
    WHERE organization_id = p_org_id
      AND user_id = auth.uid()
      AND role = 'Owner'
  );
$$;

-- ============================================================================
-- organizations: rewrite policies to use is_org_member / is_org_admin
-- ============================================================================
DROP POLICY IF EXISTS "Users can view their organizations" ON organizations;
CREATE POLICY "Users can view their organizations"
  ON organizations FOR SELECT
  USING (is_org_member(id));

DROP POLICY IF EXISTS "Users can update their organizations" ON organizations;
CREATE POLICY "Users can update their organizations"
  ON organizations FOR UPDATE
  USING (is_org_admin(id))
  WITH CHECK (is_org_admin(id));

DROP POLICY IF EXISTS "Users can create organizations" ON organizations;
CREATE POLICY "Users can create organizations"
  ON organizations FOR INSERT
  WITH CHECK (is_org_admin(id));

-- ============================================================================
-- organization_members: rewrite policies (FIXES THE RECURSION)
-- ============================================================================
DROP POLICY IF EXISTS "Users can view organization members" ON organization_members;
CREATE POLICY "Users can view organization members"
  ON organization_members FOR SELECT
  USING (is_org_member(organization_id));

DROP POLICY IF EXISTS "Admins can manage organization members" ON organization_members;
CREATE POLICY "Admins can manage organization members"
  ON organization_members FOR INSERT
  WITH CHECK (is_org_admin(organization_id));

DROP POLICY IF EXISTS "Admins can update organization members" ON organization_members;
CREATE POLICY "Admins can update organization members"
  ON organization_members FOR UPDATE
  USING (is_org_admin(organization_id))
  WITH CHECK (is_org_admin(organization_id));

DROP POLICY IF EXISTS "Admins can delete organization members" ON organization_members;
CREATE POLICY "Admins can delete organization members"
  ON organization_members FOR DELETE
  USING (is_org_admin(organization_id));

-- ============================================================================
-- leads: rewrite policies to use helper functions
-- ============================================================================
DROP POLICY IF EXISTS "Users can view leads in their organization" ON leads;
CREATE POLICY "Users can view leads in their organization"
  ON leads FOR SELECT
  USING (is_org_member(organization_id));

DROP POLICY IF EXISTS "Users can create leads in their organization" ON leads;
CREATE POLICY "Users can create leads in their organization"
  ON leads FOR INSERT
  WITH CHECK (is_org_member(organization_id));

DROP POLICY IF EXISTS "Users can update leads" ON leads;
CREATE POLICY "Users can update leads"
  ON leads FOR UPDATE
  USING (is_org_member(organization_id) AND can_edit_lead(id))
  WITH CHECK (is_org_member(organization_id) AND can_edit_lead(id));

DROP POLICY IF EXISTS "Users can delete leads" ON leads;
CREATE POLICY "Users can delete leads"
  ON leads FOR DELETE
  USING (is_org_admin(organization_id));

-- ============================================================================
-- lead_qualifications: rewrite policies
-- ============================================================================
DROP POLICY IF EXISTS "Users can view qualifications for their organization's leads" ON lead_qualifications;
CREATE POLICY "Users can view qualifications for their organization's leads"
  ON lead_qualifications FOR SELECT
  USING (is_org_member(organization_id));

DROP POLICY IF EXISTS "Users can insert qualifications" ON lead_qualifications;
CREATE POLICY "Users can insert qualifications"
  ON lead_qualifications FOR INSERT
  WITH CHECK (is_org_member(organization_id));

DROP POLICY IF EXISTS "Users can update qualifications" ON lead_qualifications;
CREATE POLICY "Users can update qualifications"
  ON lead_qualifications FOR UPDATE
  USING (is_org_member(organization_id));

DROP POLICY IF EXISTS "Users can delete qualifications" ON lead_qualifications;
CREATE POLICY "Users can delete qualifications"
  ON lead_qualifications FOR DELETE
  USING (is_org_admin(organization_id));

-- ============================================================================
-- follow_up_messages: rewrite policies
-- ============================================================================
DROP POLICY IF EXISTS "Users can view messages for their organization's leads" ON follow_up_messages;
CREATE POLICY "Users can view messages for their organization's leads"
  ON follow_up_messages FOR SELECT
  USING (is_org_member(organization_id));

DROP POLICY IF EXISTS "Users can create messages" ON follow_up_messages;
CREATE POLICY "Users can create messages"
  ON follow_up_messages FOR INSERT
  WITH CHECK (is_org_member(organization_id));

DROP POLICY IF EXISTS "Users can update messages" ON follow_up_messages;
CREATE POLICY "Users can update messages"
  ON follow_up_messages FOR UPDATE
  USING (is_org_member(organization_id) AND can_edit_lead(lead_id))
  WITH CHECK (is_org_member(organization_id));

DROP POLICY IF EXISTS "Users can delete messages" ON follow_up_messages;
CREATE POLICY "Users can delete messages"
  ON follow_up_messages FOR DELETE
  USING (is_org_admin(organization_id));

-- ============================================================================
-- approval_queue: rewrite policies
-- ============================================================================
DROP POLICY IF EXISTS "Users can view approvals for their organization" ON approval_queue;
CREATE POLICY "Users can view approvals for their organization"
  ON approval_queue FOR SELECT
  USING (is_org_member(organization_id));

DROP POLICY IF EXISTS "Users can create approvals" ON approval_queue;
CREATE POLICY "Users can create approvals"
  ON approval_queue FOR INSERT
  WITH CHECK (is_org_member(organization_id));

DROP POLICY IF EXISTS "Users can update approvals" ON approval_queue;
CREATE POLICY "Users can update approvals"
  ON approval_queue FOR UPDATE
  USING (is_org_member(organization_id));

DROP POLICY IF EXISTS "Users can delete approvals" ON approval_queue;
CREATE POLICY "Users can delete approvals"
  ON approval_queue FOR DELETE
  USING (is_org_admin(organization_id));

-- ============================================================================
-- lead_activities: rewrite policies (append-only)
-- ============================================================================
DROP POLICY IF EXISTS "Users can view activities for their organization's leads" ON lead_activities;
CREATE POLICY "Users can view activities for their organization's leads"
  ON lead_activities FOR SELECT
  USING (is_org_member(organization_id));

DROP POLICY IF EXISTS "Users can create activities" ON lead_activities;
CREATE POLICY "Users can create activities"
  ON lead_activities FOR INSERT
  WITH CHECK (is_org_member(organization_id));

DROP POLICY IF EXISTS "Users can delete activities" ON lead_activities;
CREATE POLICY "Users can delete activities"
  ON lead_activities FOR DELETE
  USING (is_org_admin(organization_id));

-- ============================================================================
-- automation_workflows: rewrite policies
-- ============================================================================
DROP POLICY IF EXISTS "Users can view workflows for their organization" ON automation_workflows;
CREATE POLICY "Users can view workflows for their organization"
  ON automation_workflows FOR SELECT
  USING (is_org_member(organization_id));

DROP POLICY IF EXISTS "Admins can create workflows" ON automation_workflows;
CREATE POLICY "Admins can create workflows"
  ON automation_workflows FOR INSERT
  WITH CHECK (is_org_admin(organization_id));

DROP POLICY IF EXISTS "Admins can update workflows" ON automation_workflows;
CREATE POLICY "Admins can update workflows"
  ON automation_workflows FOR UPDATE
  USING (is_org_admin(organization_id))
  WITH CHECK (is_org_admin(organization_id));

DROP POLICY IF EXISTS "Admins can delete workflows" ON automation_workflows;
CREATE POLICY "Admins can delete workflows"
  ON automation_workflows FOR DELETE
  USING (is_org_admin(organization_id));

-- ============================================================================
-- automation_executions: rewrite policies
-- ============================================================================
DROP POLICY IF EXISTS "Users can view executions for their organization" ON automation_executions;
CREATE POLICY "Users can view executions for their organization"
  ON automation_executions FOR SELECT
  USING (is_org_member(organization_id));

DROP POLICY IF EXISTS "System can create executions" ON automation_executions;
CREATE POLICY "System can create executions"
  ON automation_executions FOR INSERT
  WITH CHECK (is_org_member(organization_id));

DROP POLICY IF EXISTS "System can update executions" ON automation_executions;
CREATE POLICY "System can update executions"
  ON automation_executions FOR UPDATE
  USING (is_org_member(organization_id));

DROP POLICY IF EXISTS "Users can delete executions" ON automation_executions;
CREATE POLICY "Users can delete executions"
  ON automation_executions FOR DELETE
  USING (is_org_admin(organization_id));

-- ============================================================================
-- integration_configs: rewrite policies
-- ============================================================================
DROP POLICY IF EXISTS "Users can view integrations for their organization" ON integration_configs;
CREATE POLICY "Users can view integrations for their organization"
  ON integration_configs FOR SELECT
  USING (is_org_member(organization_id));

DROP POLICY IF EXISTS "Admins can create integrations" ON integration_configs;
CREATE POLICY "Admins can create integrations"
  ON integration_configs FOR INSERT
  WITH CHECK (is_org_admin(organization_id));

DROP POLICY IF EXISTS "Admins can update integrations" ON integration_configs;
CREATE POLICY "Admins can update integrations"
  ON integration_configs FOR UPDATE
  USING (is_org_admin(organization_id))
  WITH CHECK (is_org_admin(organization_id));

DROP POLICY IF EXISTS "Admins can delete integrations" ON integration_configs;
CREATE POLICY "Admins can delete integrations"
  ON integration_configs FOR DELETE
  USING (is_org_admin(organization_id));