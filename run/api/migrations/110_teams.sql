-- 110 teams (twist 1, J16): nested teams per org (depth 1..5) and team memberships.
CREATE TABLE teams (
  id text NOT NULL CONSTRAINT teams_pkey PRIMARY KEY,
  seq bigint GENERATED ALWAYS AS IDENTITY CONSTRAINT teams_seq_key UNIQUE,
  org_id text NOT NULL CONSTRAINT teams_org_id_fkey REFERENCES orgs (id) ON DELETE CASCADE,
  name text NOT NULL CONSTRAINT teams_name_chk CHECK (char_length(name) BETWEEN 1 AND 200),
  parent_team_id text NULL,
  depth integer NOT NULL CONSTRAINT teams_depth_chk CHECK (depth BETWEEN 1 AND 5),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT teams_id_org_key UNIQUE (id, org_id),
  CONSTRAINT teams_parent_fk FOREIGN KEY (parent_team_id) REFERENCES teams (id) ON DELETE RESTRICT,
  CONSTRAINT teams_no_self_parent_chk CHECK (parent_team_id IS DISTINCT FROM id)
);
CREATE INDEX teams_org_seq_idx ON teams (org_id, seq);
CREATE INDEX teams_parent_idx ON teams (parent_team_id);
CREATE TABLE team_members (
  team_id text NOT NULL,
  org_id text NOT NULL,
  user_id text NOT NULL,
  role text NOT NULL CONSTRAINT team_members_role_chk CHECK (role IN ('lead', 'member')),
  seq bigint GENERATED ALWAYS AS IDENTITY CONSTRAINT team_members_seq_key UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT team_members_pkey PRIMARY KEY (team_id, user_id),
  CONSTRAINT team_members_team_fk FOREIGN KEY (team_id, org_id) REFERENCES teams (id, org_id) ON DELETE CASCADE,
  CONSTRAINT team_members_membership_fk FOREIGN KEY (org_id, user_id) REFERENCES memberships (org_id, user_id) ON DELETE CASCADE
);
CREATE INDEX team_members_team_seq_idx ON team_members (team_id, seq);
CREATE INDEX team_members_org_user_idx ON team_members (org_id, user_id);
CREATE INDEX team_members_user_role_idx ON team_members (user_id, role);
