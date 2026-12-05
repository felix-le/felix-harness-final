-- 090 webhooks (J11): registry, outbox events, per-webhook jobs, delivery attempts.
CREATE TABLE webhooks (
  id text NOT NULL CONSTRAINT webhooks_pkey PRIMARY KEY,
  seq bigint GENERATED ALWAYS AS IDENTITY CONSTRAINT webhooks_seq_key UNIQUE,
  org_id text NOT NULL CONSTRAINT webhooks_org_id_fkey REFERENCES orgs (id) ON DELETE CASCADE,
  url text NOT NULL,
  events text[] NOT NULL CONSTRAINT webhooks_events_chk CHECK (cardinality(events) BETWEEN 1 AND 5),
  secret text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX webhooks_org_seq_idx ON webhooks (org_id, seq);
CREATE TABLE webhook_events (
  id text NOT NULL CONSTRAINT webhook_events_pkey PRIMARY KEY,
  org_id text NOT NULL CONSTRAINT webhook_events_org_id_fkey REFERENCES orgs (id) ON DELETE CASCADE,
  type text NOT NULL,
  payload text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE webhook_jobs (
  event_id text NOT NULL CONSTRAINT webhook_jobs_event_id_fkey REFERENCES webhook_events (id) ON DELETE CASCADE,
  webhook_id text NOT NULL CONSTRAINT webhook_jobs_webhook_id_fkey REFERENCES webhooks (id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CONSTRAINT webhook_jobs_status_chk CHECK (status IN ('pending', 'delivered', 'failed')),
  attempts int NOT NULL DEFAULT 0 CONSTRAINT webhook_jobs_attempts_chk CHECK (attempts >= 0 AND attempts <= 5),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  CONSTRAINT webhook_jobs_pkey PRIMARY KEY (event_id, webhook_id)
);
CREATE INDEX webhook_jobs_due_idx ON webhook_jobs (next_attempt_at) WHERE status = 'pending';
CREATE TABLE webhook_deliveries (
  id text NOT NULL CONSTRAINT webhook_deliveries_pkey PRIMARY KEY,
  seq bigint GENERATED ALWAYS AS IDENTITY CONSTRAINT webhook_deliveries_seq_key UNIQUE,
  webhook_id text NOT NULL CONSTRAINT webhook_deliveries_webhook_id_fkey REFERENCES webhooks (id) ON DELETE CASCADE,
  event_id text NOT NULL,
  type text NOT NULL,
  attempt int NOT NULL,
  status_code int,
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX webhook_deliveries_webhook_seq_idx ON webhook_deliveries (webhook_id, seq);
