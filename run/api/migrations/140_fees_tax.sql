-- 140 fees and tax (twist 2, J22). Stored per ticket: price_paid + fee + tax; order total = subtotal - discount + fees + tax (I36).
ALTER TABLE ticket_types ADD COLUMN fee_cents bigint NOT NULL DEFAULT 0;
ALTER TABLE ticket_types ADD CONSTRAINT tt_fee_range CHECK (fee_cents BETWEEN 0 AND 100000000);
ALTER TABLE events ADD COLUMN tax_rate_bps bigint NOT NULL DEFAULT 0;
ALTER TABLE events ADD CONSTRAINT ev_tax_range CHECK (tax_rate_bps BETWEEN 0 AND 2500);

-- Per-unit amounts frozen at order create (a pending order has no tickets yet); pay copies them onto the tickets.
ALTER TABLE order_items ADD COLUMN paid_unit_cents bigint NOT NULL DEFAULT 0;
ALTER TABLE order_items ADD COLUMN fee_unit_cents bigint NOT NULL DEFAULT 0;
ALTER TABLE order_items ADD COLUMN tax_unit_cents bigint NOT NULL DEFAULT 0;
UPDATE order_items SET paid_unit_cents = unit_price_cents;
ALTER TABLE order_items ADD CONSTRAINT oi_amounts_chk CHECK (paid_unit_cents >= 0 AND fee_unit_cents >= 0 AND tax_unit_cents >= 0);

ALTER TABLE tickets ADD COLUMN price_paid_cents bigint NOT NULL DEFAULT 0;
ALTER TABLE tickets ADD COLUMN fee_cents bigint NOT NULL DEFAULT 0;
ALTER TABLE tickets ADD COLUMN tax_cents bigint NOT NULL DEFAULT 0;
ALTER TABLE tickets ADD COLUMN refunded_cents bigint;
UPDATE tickets SET price_paid_cents = price_cents;
UPDATE tickets SET refunded_cents = price_cents WHERE status = 'void';
ALTER TABLE tickets ADD CONSTRAINT tk_amounts CHECK (price_paid_cents >= 0 AND fee_cents >= 0 AND tax_cents >= 0);
ALTER TABLE tickets ADD CONSTRAINT tk_refunded_le CHECK (refunded_cents IS NULL OR (refunded_cents >= 0 AND refunded_cents <= price_paid_cents + fee_cents + tax_cents));

ALTER TABLE orders ADD COLUMN subtotal_cents bigint NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN discount_cents bigint NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN fees_cents bigint NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN tax_cents bigint NOT NULL DEFAULT 0;
UPDATE orders SET subtotal_cents = total_cents;
ALTER TABLE orders ADD CONSTRAINT ord_total_identity CHECK (total_cents = subtotal_cents - discount_cents + fees_cents + tax_cents);
