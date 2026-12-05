-- 170 ticket transfers (J25, twist 2). holder_email_lc (migration 040) already carries lower(holder_email) and its index.
ALTER TABLE tickets ADD COLUMN transfer_count int NOT NULL DEFAULT 0;
ALTER TABLE tickets ADD CONSTRAINT tk_transfer_ck CHECK (transfer_count BETWEEN 0 AND 3);
