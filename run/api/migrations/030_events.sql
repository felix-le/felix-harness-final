-- 030 events (J4): events, ticket types, and the orders skeleton that `remaining` reads (J5 fills orders in).
CREATE TABLE events (
  id text NOT NULL CONSTRAINT events_pkey PRIMARY KEY,
  seq bigint GENERATED ALWAYS AS IDENTITY CONSTRAINT events_seq_key UNIQUE,
  org_id text NOT NULL CONSTRAINT events_org_id_fkey REFERENCES orgs (id),
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  timezone text NOT NULL,
  starts_local timestamp NOT NULL,
  ends_local timestamp NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'draft' CONSTRAINT events_status_chk CHECK (status IN ('draft', 'published', 'cancelled')),
  has_cover boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT events_times_chk CHECK (ends_at > starts_at)
);
CREATE INDEX events_org_seq_idx ON events (org_id, seq);
CREATE INDEX events_published_seq_idx ON events (seq) WHERE status = 'published';

CREATE TABLE ticket_types (
  id text NOT NULL CONSTRAINT ticket_types_pkey PRIMARY KEY,
  seq bigint GENERATED ALWAYS AS IDENTITY CONSTRAINT ticket_types_seq_key UNIQUE,
  event_id text NOT NULL CONSTRAINT ticket_types_event_id_fkey REFERENCES events (id),
  name text NOT NULL,
  price_cents bigint NOT NULL CONSTRAINT tt_price_chk CHECK (price_cents BETWEEN 0 AND 100000000),
  quantity int NOT NULL CONSTRAINT tt_qty_chk CHECK (quantity BETWEEN 1 AND 1000000),
  max_per_order int NOT NULL DEFAULT 10 CONSTRAINT tt_max_chk CHECK (max_per_order BETWEEN 1 AND 1000),
  sales_start timestamptz,
  sales_end timestamptz,
  sold_qty int NOT NULL DEFAULT 0 CONSTRAINT tt_sold_chk CHECK (sold_qty >= 0 AND sold_qty <= quantity),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tt_window_chk CHECK (sales_start IS NULL OR sales_end IS NULL OR sales_start < sales_end)
);
CREATE INDEX ticket_types_event_seq_idx ON ticket_types (event_id, seq);

CREATE TABLE orders (
  id text NOT NULL CONSTRAINT orders_pkey PRIMARY KEY,
  seq bigint GENERATED ALWAYS AS IDENTITY CONSTRAINT orders_seq_key UNIQUE,
  user_id text NOT NULL CONSTRAINT orders_user_id_fkey REFERENCES users (id),
  event_id text NOT NULL CONSTRAINT orders_event_id_fkey REFERENCES events (id),
  org_id text NOT NULL CONSTRAINT orders_org_id_fkey REFERENCES orgs (id),
  status text NOT NULL CONSTRAINT orders_status_chk CHECK (status IN ('pending', 'paid', 'cancelled', 'expired', 'partially_refunded', 'refunded')),
  total_cents bigint NOT NULL CONSTRAINT orders_total_chk CHECK (total_cents >= 0),
  expires_at timestamptz NOT NULL,
  card_last4 text,
  source text NOT NULL DEFAULT 'purchase' CONSTRAINT orders_source_chk CHECK (source IN ('purchase', 'waitlist')),
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX orders_user_seq_idx ON orders (user_id, seq);
CREATE INDEX orders_org_seq_idx ON orders (org_id, seq);
CREATE INDEX orders_event_idx ON orders (event_id);
CREATE INDEX orders_pending_expires_idx ON orders (expires_at) WHERE status = 'pending';

CREATE TABLE order_items (
  order_id text NOT NULL CONSTRAINT order_items_order_id_fkey REFERENCES orders (id),
  ticket_type_id text NOT NULL CONSTRAINT order_items_ticket_type_id_fkey REFERENCES ticket_types (id),
  quantity int NOT NULL CONSTRAINT oi_qty_chk CHECK (quantity >= 1),
  unit_price_cents bigint NOT NULL,
  CONSTRAINT order_items_pkey PRIMARY KEY (order_id, ticket_type_id)
);
CREATE INDEX order_items_tt_idx ON order_items (ticket_type_id);
