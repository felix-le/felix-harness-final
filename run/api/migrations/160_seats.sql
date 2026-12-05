-- 160 reserved seats (twist 2, J24a). Seat rows are for the map and for holds; quantity stays = seat count, so
-- remaining = quantity - sold_qty - held keeps the I1 expression. All seat writes run under the ticket type row lock.
ALTER TABLE ticket_types ADD COLUMN seated boolean NOT NULL DEFAULT false;

CREATE TABLE seats (
  id bigint GENERATED ALWAYS AS IDENTITY CONSTRAINT seats_pkey PRIMARY KEY,
  ticket_type_id text NOT NULL CONSTRAINT seats_ticket_type_id_fkey REFERENCES ticket_types (id),
  label text NOT NULL,
  seq bigint NOT NULL,
  status text NOT NULL DEFAULT 'available' CONSTRAINT seats_status_ck CHECK (status IN ('available', 'held', 'sold')),
  -- deferred: order create holds the seats before it inserts the order row (same transaction)
  order_id text CONSTRAINT seats_order_id_fkey REFERENCES orders (id) DEFERRABLE INITIALLY DEFERRED,
  ticket_id text CONSTRAINT seats_ticket_id_fkey REFERENCES tickets (id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT seats_tt_seq UNIQUE (ticket_type_id, seq),
  CONSTRAINT seats_state_ck CHECK (
    (status = 'available' AND order_id IS NULL AND ticket_id IS NULL)
    OR (status = 'held' AND order_id IS NOT NULL AND ticket_id IS NULL)
    OR (status = 'sold' AND order_id IS NOT NULL AND ticket_id IS NOT NULL))
);
CREATE UNIQUE INDEX seats_tt_label_lc ON seats (ticket_type_id, lower(label));
CREATE INDEX seats_order_idx ON seats (order_id) WHERE order_id IS NOT NULL;
CREATE INDEX seats_ticket_idx ON seats (ticket_id) WHERE ticket_id IS NOT NULL;

ALTER TABLE order_items ADD COLUMN seats text[];
ALTER TABLE tickets ADD COLUMN seat text;
