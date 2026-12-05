-- 010 auth (J2): users and sessions. Tokens are stored only as SHA-256 hex.
CREATE TABLE users (
  id text NOT NULL CONSTRAINT users_pkey PRIMARY KEY,
  seq bigint GENERATED ALWAYS AS IDENTITY CONSTRAINT users_seq_key UNIQUE,
  email text NOT NULL,
  email_lc text NOT NULL CONSTRAINT users_email_lc_key UNIQUE,
  name text NOT NULL,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sessions (
  token_hash text NOT NULL CONSTRAINT sessions_pkey PRIMARY KEY,
  user_id text NOT NULL CONSTRAINT sessions_user_id_fkey REFERENCES users (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_id_idx ON sessions (user_id);
CREATE INDEX sessions_expires_at_idx ON sessions (expires_at);
