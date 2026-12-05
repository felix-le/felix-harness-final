-- 070 waitlist (J8): FIFO per ticket type, one entry per user
CREATE TABLE waitlist_entries (
  id text NOT NULL CONSTRAINT waitlist_entries_pkey PRIMARY KEY,
  seq bigint GENERATED ALWAYS AS IDENTITY CONSTRAINT waitlist_entries_seq_key UNIQUE,
  ticket_type_id text NOT NULL CONSTRAINT waitlist_entries_ticket_type_id_fkey REFERENCES ticket_types (id),
  user_id text NOT NULL CONSTRAINT waitlist_entries_user_id_fkey REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT waitlist_tt_user_key UNIQUE (ticket_type_id, user_id)
);
CREATE INDEX waitlist_tt_seq_idx ON waitlist_entries (ticket_type_id, seq);
