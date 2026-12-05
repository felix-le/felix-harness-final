-- J14 (R17): only indexes a list/summary query needs; the keyset list indexes ship with their tables.
-- Ledger summary (gross/refunded per org and type) scans an index only.
CREATE INDEX IF NOT EXISTS ledger_org_type_idx ON ledger_entries (org_id, type) INCLUDE (amount_cents);
