-- ============================================================================
-- AI LeadFlow — Seed Data
-- ============================================================================
-- Sample data for local development only.
-- Run with: supabase db reset (or: supabase db seed)
-- ============================================================================

-- Insert a test organization
INSERT INTO organizations (id, name, slug) VALUES
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Acme Corporation', 'acme-corporation'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'TechStart Inc.', 'techstart-inc')
ON CONFLICT (id) DO NOTHING;

-- Note: organization_members and other tables require real Supabase auth.users IDs
-- which are generated on signup. This seed is intentionally minimal to avoid
-- breaking authentication flows. Add member records after users register.