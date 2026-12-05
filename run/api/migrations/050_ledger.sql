-- 050 ledger (J6). Append-only (I5); at most one payment entry per order (I3).
CREATE TABLE ledger_entries (
  id text NOT NULL CONSTRAINT ledger_entries_pkey PRIMARY KEY,
  seq bigint GENERATED ALWAYS AS IDENTITY CONSTRAINT ledger_entries_seq_key UNIQUE,
  org_id text NOT NULL CONSTRAINT ledger_entries_org_id_fkey REFERENCES orgs (id),
  order_id text NOT NULL CONSTRAINT ledger_entries_order_id_fkey REFERENCES orders (id),
  refund_id text,
  type text NOT NULL CONSTRAINT ledger_type_chk CHECK (type IN ('payment', 'refund')),
  amount_cents bigint NOT NULL CONSTRAINT ledger_amount_chk CHECK (amount_cents >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ledger_payment_once_idx ON ledger_entries (order_id) WHERE type = 'payment';
CREATE INDEX ledger_org_seq_idx ON ledger_entries (org_id, seq);
CREATE INDEX ledger_order_idx ON ledger_entries (order_id);

CREATE FUNCTION ledger_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ledger_entries is append-only';
END $$;
CREATE TRIGGER ledger_entries_append_only BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION ledger_append_only();
