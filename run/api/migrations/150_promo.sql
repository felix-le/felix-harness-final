-- 150 promo codes (twist 2, J23). I33: redemptions = live holding orders <= max_redemptions. I34: one live redemption per (promo,user).
CREATE TABLE promo_codes (
  id text NOT NULL CONSTRAINT promo_codes_pkey PRIMARY KEY,
  seq bigint GENERATED ALWAYS AS IDENTITY CONSTRAINT promo_codes_seq_key UNIQUE,
  event_id text NOT NULL CONSTRAINT promo_codes_event_id_fkey REFERENCES events (id),
  code text NOT NULL,
  code_lc text NOT NULL,
  discount_type text NOT NULL CONSTRAINT promo_type_ck CHECK (discount_type IN ('percent', 'amount')),
  discount_value bigint NOT NULL CONSTRAINT promo_value_ck CHECK (discount_value >= 1),
  ticket_type_ids text[] NOT NULL DEFAULT '{}',
  starts_at timestamptz,
  ends_at timestamptz,
  max_redemptions bigint CONSTRAINT promo_max_ck CHECK (max_redemptions IS NULL OR max_redemptions >= 1),
  redemptions bigint NOT NULL DEFAULT 0 CONSTRAINT promo_redemptions_ck CHECK (redemptions >= 0),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT promo_event_code_lc UNIQUE (event_id, code_lc),
  CONSTRAINT promo_window_ck CHECK (starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at),
  CONSTRAINT promo_pct_range CHECK (discount_type <> 'percent' OR discount_value <= 100),
  CONSTRAINT promo_cap_ck CHECK (max_redemptions IS NULL OR redemptions <= max_redemptions)
);
CREATE INDEX promo_codes_event_seq_idx ON promo_codes (event_id, seq);

ALTER TABLE orders ADD COLUMN promo_id text CONSTRAINT orders_promo_id_fkey REFERENCES promo_codes (id);

CREATE TABLE promo_redemptions (
  id text NOT NULL CONSTRAINT promo_redemptions_pkey PRIMARY KEY,
  promo_id text NOT NULL CONSTRAINT promo_redemptions_promo_id_fkey REFERENCES promo_codes (id),
  order_id text NOT NULL CONSTRAINT promo_redemptions_order_id_key UNIQUE CONSTRAINT promo_redemptions_order_id_fkey REFERENCES orders (id),
  user_id text NOT NULL CONSTRAINT promo_redemptions_user_id_fkey REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz
);
CREATE UNIQUE INDEX promo_redemptions_live_user ON promo_redemptions (promo_id, user_id) WHERE released_at IS NULL;
CREATE INDEX promo_redemptions_live_idx ON promo_redemptions (promo_id) WHERE released_at IS NULL;
