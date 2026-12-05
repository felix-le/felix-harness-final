-- 130 webhook owner (twist 1, J19): who created a webhook and whether it is org-wide or lead-scoped.
-- Old rows are org scope. A lead-scoped hook with NULL created_by receives nothing (D58).
ALTER TABLE webhooks
  ADD COLUMN created_by text NULL CONSTRAINT webhooks_created_by_fkey REFERENCES users (id) ON DELETE SET NULL,
  ADD COLUMN scope text NOT NULL DEFAULT 'org' CONSTRAINT webhooks_scope_chk CHECK (scope IN ('org', 'lead'));
CREATE INDEX webhooks_org_creator_idx ON webhooks (org_id, created_by);
