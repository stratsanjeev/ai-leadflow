-- Phase 4: AI qualification, message drafts & human approval engine — schema support.
--
-- Adds the columns the Phase 4 pipeline needs that the original schema did not
-- carry, plus a uniqueness constraint that makes qualification concurrency-safe
-- (one current qualification per lead) and an approval content snapshot that
-- enables stale-approval detection. Additive only (no destructive changes).
--
-- NOTE on approvals: approval_queue.status / approval_history.new_status are
-- lowercase in the database (CHECK constraints), so the service writes lowercase
-- values. (The shared APPROVAL_STATUSES constant is capitalized and does not match
-- these columns; this migration does not alter that, the service uses the DB values.)

-- 1) lead_qualifications: provider/model provenance + input fingerprint for
--    idempotent requalification, and one-current-per-lead (unique) so concurrent
--    qualification requests cannot create duplicates and upsert is safe.
ALTER TABLE lead_qualifications ADD COLUMN IF NOT EXISTS provider text;
ALTER TABLE lead_qualifications ADD COLUMN IF NOT EXISTS model text;
ALTER TABLE lead_qualifications ADD COLUMN IF NOT EXISTS input_fingerprint text;

CREATE UNIQUE INDEX IF NOT EXISTS lead_qualifications_lead_id_unique
  ON lead_qualifications (lead_id);

-- 2) approval_queue: snapshot of the draft content hash at review time so an
--    approval can be rejected as stale if the message changes after review.
ALTER TABLE approval_queue ADD COLUMN IF NOT EXISTS content_hash text;

-- 3) follow_up_messages: track who/when the draft was edited before approval.
ALTER TABLE follow_up_messages ADD COLUMN IF NOT EXISTS edited_by uuid
  REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE follow_up_messages ADD COLUMN IF NOT EXISTS edited_at timestamptz;

-- 4) Index supporting the approval queue listing (org + status + recency).
CREATE INDEX IF NOT EXISTS approval_queue_org_status_created_at
  ON approval_queue (organization_id, status, created_at DESC);
