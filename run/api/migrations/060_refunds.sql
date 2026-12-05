-- 060 refunds (J7). A ticket is refunded at most once (refund_tickets_pkey).
CREATE TABLE refunds (
  id text NOT NULL CONSTRAINT refunds_pkey PRIMARY KEY,
  seq bigint GENERATED ALWAYS AS IDENTITY CONSTRAINT refunds_seq_key UNIQUE,
  org_id text NOT NULL CONSTRAINT refunds_org_id_fkey REFERENCES orgs (id),
  order_id text NOT NULL CONSTRAINT refunds_order_id_fkey REFERENCES orders (id),
  amount_cents bigint NOT NULL CONSTRAINT refunds_amount_chk CHECK (amount_cents >= 0),
  reason text NOT NULL DEFAULT 'refund' CONSTRAINT refunds_reason_chk CHECK (reason IN ('refund', 'event_cancelled')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refunds_order_idx ON refunds (order_id);

CREATE TABLE refund_tickets (
  refund_id text NOT NULL CONSTRAINT refund_tickets_refund_id_fkey REFERENCES refunds (id),
  ticket_id text NOT NULL CONSTRAINT refund_tickets_ticket_id_fkey REFERENCES tickets (id),
  pos int NOT NULL DEFAULT 0,
  CONSTRAINT refund_tickets_pkey PRIMARY KEY (ticket_id)
);
CREATE INDEX refund_tickets_refund_idx ON refund_tickets (refund_id);
