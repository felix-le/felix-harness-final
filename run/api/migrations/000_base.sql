-- 000 base (J1). schema_migrations itself is created by the migration runner (api/src/db.ts).
-- One-row table: the HMAC secret for pagination cursors, generated once so cursors survive a restart.
CREATE TABLE app_secrets (
  id int NOT NULL DEFAULT 1 CONSTRAINT app_secrets_pkey PRIMARY KEY CONSTRAINT app_secrets_single_chk CHECK (id = 1),
  cursor_secret text NOT NULL
);
INSERT INTO app_secrets (id, cursor_secret)
VALUES (1, encode(sha256((gen_random_uuid()::text || gen_random_uuid()::text)::bytea), 'hex'));
