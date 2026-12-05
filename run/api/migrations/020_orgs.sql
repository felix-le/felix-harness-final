-- 020 orgs (J3): orgs and memberships. seq = insert order for keyset pagination.
CREATE TABLE orgs (
  id text NOT NULL CONSTRAINT orgs_pkey PRIMARY KEY,
  seq bigint GENERATED ALWAYS AS IDENTITY CONSTRAINT orgs_seq_key UNIQUE,
  name text NOT NULL,
  slug text NOT NULL CONSTRAINT orgs_slug_key UNIQUE CONSTRAINT orgs_slug_chk CHECK (slug ~ '^[a-z0-9-]{3,40}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE memberships (
  org_id text NOT NULL CONSTRAINT memberships_org_id_fkey REFERENCES orgs (id) ON DELETE CASCADE,
  user_id text NOT NULL CONSTRAINT memberships_user_id_fkey REFERENCES users (id) ON DELETE CASCADE,
  seq bigint GENERATED ALWAYS AS IDENTITY CONSTRAINT memberships_seq_key UNIQUE,
  role text NOT NULL CONSTRAINT memberships_role_chk CHECK (role IN ('owner', 'staff')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT memberships_pkey PRIMARY KEY (org_id, user_id)
);
CREATE INDEX memberships_user_id_idx ON memberships (user_id, seq);
