-- 080 covers (J10): one cover image per event, stored as bytes, replaced on upload.
CREATE TABLE event_covers (
  event_id text NOT NULL CONSTRAINT event_covers_pkey PRIMARY KEY CONSTRAINT event_covers_event_id_fkey REFERENCES events (id),
  mime text NOT NULL CONSTRAINT event_covers_mime_chk CHECK (mime IN ('image/png', 'image/jpeg')),
  bytes bytea NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
