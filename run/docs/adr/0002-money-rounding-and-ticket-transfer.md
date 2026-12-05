# ADR-0002: Money rounding, pricing order and ticket transfer

- **Status:** Accepted
- **Date:** 2026-12-05

## Context
Twist 2 added promo codes, per-ticket fees, event tax and ticket transfers on top of orders that already hold stock and write a ledger. Money must stay an integer number of cents, never exceed 2^53-1, and refunds must return exactly what was charged.

## Decision
- Per ticket: `price_paid = price - discount`, `fee = fee_cents`, `tax = floor(((price_paid + fee) * tax_rate_bps + 5000) / 10000)` (half-up). Bounds (fee up to 1e8, tax up to 2500 bps) keep every product below 2^53 (`api/src/orders/pricing.ts`, read).
- A percent discount is `floor(price * value / 100)`; an amount discount is capped per ticket by its price. Fee and tax apply to every ticket, even when only some are promo-eligible (D67, D69).
- Order create takes the ticket-type locks first, then checks promo redemption and seat availability in the same transaction (ADR-0001 lock order; check order D72).
- A refund returns `price_paid + tax` and keeps the fee; event cancel refunds `price_paid + fee + tax`. `refunded_cents` is written in the same UPDATE that voids the ticket.
- Transfer is one conditional `UPDATE ... WHERE holder_email_lc = $caller AND status = 'valid' AND transfer_count < 3 RETURNING` after a `FOR UPDATE` on the ticket row (`api/src/tickets/`, read). Only the current holder can read or move a ticket; everyone else gets 404 (M10-a).

## Options considered
- **Round tax per order instead of per ticket.** Rejected: partial refunds need a per-ticket amount that sums to the order tax.
- **Floats for percentages.** Rejected by the integer rule; basis points and `floor` give the same result without drift.
- **Release promo redemptions on refund.** Rejected: the spec says refunds never release (D62), accepted as a medium risk.

## Consequences
- Rounding is half-up per ticket, so an order's tax can differ by cents from tax on the order total; the contract states the per-ticket rule.
- A paid-then-refunded order still counts toward a promo cap (D62).
- Evidence: maker suite 535/535 on `b8e95d1` (ran), cross-feature ledger checks 2/2 (`work/raw/step7-short-cross.txt`, ran). The refund-path row locks are not provable black-box (M10-b).
