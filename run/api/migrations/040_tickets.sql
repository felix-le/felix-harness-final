-- 040 tickets, idempotency keys (J5)
CREATE TABLE tickets (
  id text NOT NULL CONSTRAINT tickets_pkey PRIMARY KEY,
  seq bigint GENERATED ALWAYS AS IDENTITY CONSTRAINT tickets_seq_key UNIQUE,
  order_id text CONSTRAINT tickets_order_id_fkey REFERENCES orders (id),
  event_id text NOT NULL CONSTRAINT tickets_event_id_fkey REFERENCES events (id),
  ticket_type_id text NOT NULL CONSTRAINT tickets_ticket_type_id_fkey REFERENCES ticket_types (id),
  holder_email text NOT NULL,
  holder_email_lc text NOT NULL,
  holder_name text NOT NULL,
  code text NOT NULL CONSTRAINT tickets_code_key UNIQUE,
  status text NOT NULL DEFAULT 'valid' CONSTRAINT tickets_status_chk CHECK (status IN ('valid', 'void', 'checked_in')),
  price_cents bigint NOT NULL CONSTRAINT tickets_price_chk CHECK (price_cents >= 0),
  checked_in_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tickets_checkin_chk CHECK (status <> 'checked_in' OR checked_in_at IS NOT NULL)
);
CREATE INDEX tickets_event_seq_idx ON tickets (event_id, seq);
CREATE INDEX tickets_holder_seq_idx ON tickets (holder_email_lc, seq);
CREATE INDEX tickets_order_idx ON tickets (order_id);
CREATE INDEX tickets_tt_live_idx ON tickets (ticket_type_id) WHERE status <> 'void';

CREATE TABLE idempotency_keys (
  user_id text NOT NULL CONSTRAINT idempotency_keys_user_id_fkey REFERENCES users (id),
  scope text NOT NULL,
  key text NOT NULL,
  request_hash text NOT NULL,
  status_code int NOT NULL,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT idempotency_keys_pkey PRIMARY KEY (user_id, scope, key)
);
CREATE INDEX idempotency_keys_created_idx ON idempotency_keys (created_at);
