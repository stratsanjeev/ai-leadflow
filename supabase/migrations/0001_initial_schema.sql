-- ============================================================================
-- AI LeadFlow — Initial Database Schema
-- ============================================================================
-- Creates all core tables for the multi-tenant SaaS platform.
-- All tenant tables have organization_id for RLS isolation.
-- ============================================================================

-- Enable necessary extensions
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- Helper: updated_at trigger function
-- ============================================================================
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- Helper: Get user's organization membership and role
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
-- Helper: Check if user is admin/owner of an organization
-- ============================================================================
CREATE OR REPLACE FUNCTION is_org_admin(p_org_id UUID)
RETURNS BOOLEAN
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
  RETURN v_role IN ('Owner', 'Admin');
END;
$$;

-- ============================================================================
-- Helper: Check if user can edit leads (Owner, Admin, or assigned Sales Rep)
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
-- TABLE: organizations
-- ============================================================================
CREATE TABLE organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_organizations_slug ON organizations (slug);
CREATE TRIGGER trg_organizations_updated_at
  BEFORE UPDATE ON organizations
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================================
-- TABLE: organization_members
-- ============================================================================
CREATE TABLE organization_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'Sales Representative',
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_org_user UNIQUE (organization_id, user_id),
  CONSTRAINT chk_role CHECK (role IN ('Owner', 'Admin', 'Sales Representative'))
);

CREATE INDEX idx_org_members_org ON organization_members (organization_id);
CREATE INDEX idx_org_members_user ON organization_members (user_id);
CREATE TRIGGER trg_org_members_updated_at
  BEFORE UPDATE ON organization_members
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================================
-- TABLE: leads
-- ============================================================================
CREATE TABLE leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  company TEXT NOT NULL,
  lead_source TEXT NOT NULL DEFAULT 'Manual',
  interested_service TEXT,
  enquiry_message TEXT,
  assigned_to UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'New',
  priority TEXT NOT NULL DEFAULT 'Normal',
  ai_score INTEGER,
  ai_score_tier TEXT,
  is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_lead_status CHECK (status IN (
    'New', 'Qualified', 'Awaiting Approval', 'In Review',
    'Nurture', 'Contacted', 'Follow-up', 'Converted', 'Lost'
  )),
  CONSTRAINT chk_ai_score_tier CHECK (ai_score_tier IS NULL OR ai_score_tier IN ('Hot', 'Warm', 'Cold')),
  CONSTRAINT chk_priority CHECK (priority IN ('High', 'Medium', 'Low', 'Normal'))
);

CREATE INDEX idx_leads_org ON leads (organization_id);
CREATE INDEX idx_leads_status ON leads (status);
CREATE INDEX idx_leads_email ON leads (email);
CREATE INDEX idx_leads_assigned_to ON leads (assigned_to);
CREATE INDEX idx_leads_created_at ON leads (created_at DESC);
CREATE TRIGGER trg_leads_updated_at
  BEFORE UPDATE ON leads
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================================
-- TABLE: lead_qualifications
-- ============================================================================
CREATE TABLE lead_qualifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ai_score INTEGER NOT NULL CHECK (ai_score BETWEEN 0 AND 100),
  ai_score_tier TEXT NOT NULL,
  customer_intent TEXT NOT NULL,
  qualification_summary TEXT NOT NULL,
  reasoning TEXT,
  score_breakdown JSONB,
  status TEXT NOT NULL DEFAULT 'pending',
  analyzed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_qualified_tier CHECK (ai_score_tier IN ('Hot', 'Warm', 'Cold')),
  CONSTRAINT chk_qualified_status CHECK (status IN ('pending', 'completed', 'failed'))
);

CREATE INDEX idx_lead_qualifications_lead ON lead_qualifications (lead_id);
CREATE INDEX idx_lead_qualifications_org ON lead_qualifications (organization_id);
CREATE INDEX idx_lead_qualifications_status ON lead_qualifications (status);

-- ============================================================================
-- TABLE: follow_up_messages
-- ============================================================================
CREATE TABLE follow_up_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  message_type TEXT NOT NULL,
  subject TEXT,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  generated_by_ai BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_message_status CHECK (status IN ('pending', 'approved', 'rejected', 'executed', 'failed')),
  CONSTRAINT chk_message_type CHECK (message_type IN (
    'Initial response', 'Follow-up', 'Appointment enquiry',
    'Service information', 'Re-engagement'
  ))
);

CREATE INDEX idx_follow_up_messages_lead ON follow_up_messages (lead_id);
CREATE INDEX idx_follow_up_messages_org ON follow_up_messages (organization_id);
CREATE INDEX idx_follow_up_messages_status ON follow_up_messages (status);
CREATE TRIGGER trg_follow_up_messages_updated_at
  BEFORE UPDATE ON follow_up_messages
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================================
-- TABLE: approval_queue
-- ============================================================================
CREATE TABLE approval_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  message_id UUID NOT NULL REFERENCES follow_up_messages(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending',
  reviewed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  review_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_approval_status CHECK (status IN ('pending', 'approved', 'rejected', 'executed', 'failed'))
);

CREATE INDEX idx_approval_queue_org ON approval_queue (organization_id);
CREATE INDEX idx_approval_queue_status ON approval_queue (status);
CREATE INDEX idx_approval_queue_lead ON approval_queue (lead_id);
CREATE INDEX idx_approval_queue_message ON approval_queue (message_id);
CREATE TRIGGER trg_approval_queue_updated_at
  BEFORE UPDATE ON approval_queue
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================================
-- TABLE: lead_activities
-- ============================================================================
CREATE TABLE lead_activities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  activity_type TEXT NOT NULL,
  description TEXT,
  metadata JSONB,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_lead_activities_lead ON lead_activities (lead_id);
CREATE INDEX idx_lead_activities_org ON lead_activities (organization_id);
CREATE INDEX idx_lead_activities_created_at ON lead_activities (created_at DESC);

-- ============================================================================
-- TABLE: automation_workflows
-- ============================================================================
CREATE TABLE automation_workflows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  workflow_type TEXT NOT NULL,
  description TEXT,
  config JSONB,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  n8n_workflow_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_workflow_type CHECK (workflow_type IN (
    'New Lead Notification', 'AI Qualification', 'Team Notification',
    'Approval Task', 'Approved Follow-up', 'Re-engagement'
  ))
);

CREATE INDEX idx_automation_workflows_org ON automation_workflows (organization_id);
CREATE INDEX idx_automation_workflows_type ON automation_workflows (workflow_type);
CREATE TRIGGER trg_automation_workflows_updated_at
  BEFORE UPDATE ON automation_workflows
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================================
-- TABLE: automation_executions
-- ============================================================================
CREATE TABLE automation_executions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  workflow_id UUID NOT NULL REFERENCES automation_workflows(id) ON DELETE CASCADE,
  approval_id UUID REFERENCES approval_queue(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'running',
  result JSONB,
  error_message TEXT,
  n8n_execution_id TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  duration_ms INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_execution_status CHECK (status IN ('running', 'success', 'failed', 'skipped'))
);

CREATE INDEX idx_automation_executions_org ON automation_executions (organization_id);
CREATE INDEX idx_automation_executions_workflow ON automation_executions (workflow_id);
CREATE INDEX idx_automation_executions_status ON automation_executions (status);
CREATE INDEX idx_automation_executions_started_at ON automation_executions (started_at DESC);

-- ============================================================================
-- TABLE: integration_configs
-- ============================================================================
CREATE TABLE integration_configs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  integration_type TEXT NOT NULL,
  name TEXT NOT NULL,
  config JSONB NOT NULL DEFAULT '{}',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_integration_type CHECK (integration_type IN (
    'Website Form', 'n8n', 'LLM Provider', 'Email Service', 'External CRM'
  ))
);

CREATE INDEX idx_integration_configs_org ON integration_configs (organization_id);
CREATE INDEX idx_integration_configs_type ON integration_configs (integration_type);
CREATE TRIGGER trg_integration_configs_updated_at
  BEFORE UPDATE ON integration_configs
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================================
-- RLS POLICIES
-- ============================================================================

-- Enable RLS on all tenant tables
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE lead_qualifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE follow_up_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE approval_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE lead_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE automation_workflows ENABLE ROW LEVEL SECURITY;
ALTER TABLE automation_executions ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration_configs ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- organizations RLS
-- ---------------------------------------------------------------------------
CREATE POLICY "Users can view their organizations"
  ON organizations FOR SELECT
  USING (
    id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid()
    )
  );

CREATE POLICY "Users can update their organizations"
  ON organizations FOR UPDATE
  USING (
    id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid() AND role IN ('Owner', 'Admin')
    )
  )
  WITH CHECK (
    id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid() AND role IN ('Owner', 'Admin')
    )
  );

CREATE POLICY "Owners can create organizations"
  ON organizations FOR INSERT
  WITH CHECK (true);

-- ---------------------------------------------------------------------------
-- organization_members RLS
-- ---------------------------------------------------------------------------
CREATE POLICY "Users can view organization members"
  ON organization_members FOR SELECT
  USING (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid()
    )
  );

CREATE POLICY "Admins can manage organization members"
  ON organization_members FOR INSERT
  WITH CHECK (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid() AND role IN ('Owner', 'Admin')
    )
  );

CREATE POLICY "Admins can update organization members"
  ON organization_members FOR UPDATE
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

CREATE POLICY "Admins can delete organization members"
  ON organization_members FOR DELETE
  USING (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid() AND role IN ('Owner', 'Admin')
    )
  );

-- ---------------------------------------------------------------------------
-- leads RLS
-- ---------------------------------------------------------------------------
CREATE POLICY "Users can view leads in their organization"
  ON leads FOR SELECT
  USING (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid()
    )
  );

CREATE POLICY "Users can create leads in their organization"
  ON leads FOR INSERT
  WITH CHECK (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid()
    )
  );

CREATE POLICY "Users can update leads"
  ON leads FOR UPDATE
  USING (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid()
    )
    AND can_edit_lead(id)
  )
  WITH CHECK (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid()
    )
    AND can_edit_lead(id)
  );

CREATE POLICY "Users can delete leads"
  ON leads FOR DELETE
  USING (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid() AND role IN ('Owner', 'Admin')
    )
  );

-- ---------------------------------------------------------------------------
-- lead_qualifications RLS
-- ---------------------------------------------------------------------------
CREATE POLICY "Users can view qualifications for their organization's leads"
  ON lead_qualifications FOR SELECT
  USING (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid()
    )
  );

CREATE POLICY "Users can insert qualifications"
  ON lead_qualifications FOR INSERT
  WITH CHECK (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid()
    )
  );

CREATE POLICY "Users can update qualifications"
  ON lead_qualifications FOR UPDATE
  USING (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid()
    )
  );

CREATE POLICY "Users can delete qualifications"
  ON lead_qualifications FOR DELETE
  USING (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid() AND role IN ('Owner', 'Admin')
    )
  );

-- ---------------------------------------------------------------------------
-- follow_up_messages RLS
-- ---------------------------------------------------------------------------
CREATE POLICY "Users can view messages for their organization's leads"
  ON follow_up_messages FOR SELECT
  USING (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid()
    )
  );

CREATE POLICY "Users can create messages"
  ON follow_up_messages FOR INSERT
  WITH CHECK (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid()
    )
  );

CREATE POLICY "Users can update messages"
  ON follow_up_messages FOR UPDATE
  USING (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid()
    )
    AND can_edit_lead(lead_id)
  )
  WITH CHECK (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid()
    )
  );

CREATE POLICY "Users can delete messages"
  ON follow_up_messages FOR DELETE
  USING (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid() AND role IN ('Owner', 'Admin')
    )
  );

-- ---------------------------------------------------------------------------
-- approval_queue RLS
-- ---------------------------------------------------------------------------
CREATE POLICY "Users can view approvals for their organization"
  ON approval_queue FOR SELECT
  USING (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid()
    )
  );

CREATE POLICY "Users can create approvals"
  ON approval_queue FOR INSERT
  WITH CHECK (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid()
    )
  );

CREATE POLICY "Users can update approvals"
  ON approval_queue FOR UPDATE
  USING (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid()
    )
  );

CREATE POLICY "Users can delete approvals"
  ON approval_queue FOR DELETE
  USING (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid() AND role IN ('Owner', 'Admin')
    )
  );

-- ---------------------------------------------------------------------------
-- lead_activities RLS
-- ---------------------------------------------------------------------------
CREATE POLICY "Users can view activities for their organization's leads"
  ON lead_activities FOR SELECT
  USING (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid()
    )
  );

CREATE POLICY "Users can create activities"
  ON lead_activities FOR INSERT
  WITH CHECK (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid()
    )
  );

CREATE POLICY "Users can delete activities"
  ON lead_activities FOR DELETE
  USING (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid() AND role IN ('Owner', 'Admin')
    )
  );

-- ---------------------------------------------------------------------------
-- automation_workflows RLS
-- ---------------------------------------------------------------------------
CREATE POLICY "Users can view workflows for their organization"
  ON automation_workflows FOR SELECT
  USING (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid()
    )
  );

CREATE POLICY "Admins can create workflows"
  ON automation_workflows FOR INSERT
  WITH CHECK (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid() AND role IN ('Owner', 'Admin')
    )
  );

CREATE POLICY "Admins can update workflows"
  ON automation_workflows FOR UPDATE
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

CREATE POLICY "Admins can delete workflows"
  ON automation_workflows FOR DELETE
  USING (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid() AND role IN ('Owner', 'Admin')
    )
  );

-- ---------------------------------------------------------------------------
-- automation_executions RLS
-- ---------------------------------------------------------------------------
CREATE POLICY "Users can view executions for their organization"
  ON automation_executions FOR SELECT
  USING (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid()
    )
  );

CREATE POLICY "System can create executions"
  ON automation_executions FOR INSERT
  WITH CHECK (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid()
    )
  );

CREATE POLICY "System can update executions"
  ON automation_executions FOR UPDATE
  USING (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid()
    )
  );

CREATE POLICY "Users can delete executions"
  ON automation_executions FOR DELETE
  USING (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid() AND role IN ('Owner', 'Admin')
    )
  );

-- ---------------------------------------------------------------------------
-- integration_configs RLS
-- ---------------------------------------------------------------------------
CREATE POLICY "Users can view integrations for their organization"
  ON integration_configs FOR SELECT
  USING (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid()
    )
  );

CREATE POLICY "Admins can create integrations"
  ON integration_configs FOR INSERT
  WITH CHECK (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid() AND role IN ('Owner', 'Admin')
    )
  );

CREATE POLICY "Admins can update integrations"
  ON integration_configs FOR UPDATE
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

CREATE POLICY "Admins can delete integrations"
  ON integration_configs FOR DELETE
  USING (
    organization_id IN (
      SELECT organization_id FROM organization_members
      WHERE user_id = auth.uid() AND role IN ('Owner', 'Admin')
    )
  );

-- ============================================================================
-- Grant permissions to authenticated and service_role
-- ============================================================================
GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;