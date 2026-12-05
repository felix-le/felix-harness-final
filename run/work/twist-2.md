Received at 14:53 ET · elapsed ****4:0-297**** · source: work/twist2.md (human, /twist) · saved verbatim below

# Addendum B: Promo codes, transfers, reserved seats and fees

Dec 5, 2026 · @Pierre. This addendum is part of the scored spec. The original spec and Addendum A still apply unless this addendum changes them. Four changes: organizers can sell with promo codes, charge fees and tax, and sell reserved seats, and ticket holders can pass their tickets on to someone else.

Team rules from Addendum A apply to every new organizer route below: staff in teams can only use them for events they cover.

---

## 1. Promo codes

### Endpoints

| Method and path | Who | Body | Success |
|---|---|---|---|
| `POST /api/orgs/{orgId}/events/{eventId}/promo-codes` | Owner, staff | Fields below | `201 {promo_code}` |
| `GET /api/orgs/{orgId}/events/{eventId}/promo-codes` | Owner, staff | (none) | `200` paginated list of promo codes |
| `PATCH /api/orgs/{orgId}/events/{eventId}/promo-codes/{promoId}` | Owner, staff | `max_redemptions`, `ends_at`, `active` (any of them) | `200 {promo_code}` |

### Fields

| Field | Rules |
|---|---|
| `code` | Required. 4 to 32 characters: letters, digits and hyphens. Matched without regard to case, and returned in upper case. Unique within the event, otherwise `409 promo_code_taken`. |
| `discount_type` | Required. `percent` or `amount`. |
| `discount_value` | Required integer. 1 to 100 for `percent`, at least 1 (cents) for `amount`. |
| `max_redemptions` | Optional integer of at least 1. Null means unlimited. |
| `ticket_type_ids` | Optional list of this event's ticket types. The code only discounts those. Omitted or empty means every ticket type of the event. Another event's ticket type returns 400 (no specific code named). |
| `starts_at`, `ends_at` | Optional UTC timestamps. The code only works between them. `ends_at` must be after `starts_at`. |
| `active` | Defaults to true. An inactive code doesn't work. |

Responses also include `id`, `redemptions` (the current count) and `created_at`.

### Editing

- Only `max_redemptions`, `ends_at` and `active` can change. Any other field returns 400 (no specific code named).
- Lowering `max_redemptions` below the current redemptions returns `409 max_redemptions_below_used`.
- Promo codes can't be deleted. Set `active` to false instead.

### Using a code

- `POST /api/events/{eventId}/orders` accepts an optional `promo_code` in the body. One code per order.
- A code that doesn't exist for this event, is inactive, is outside its time window, or doesn't apply to any ticket type in the order returns `400 invalid_promo_code`. All four cases use the same message.
- A code that has reached `max_redemptions` returns `409 promo_code_exhausted`.
- Each user can redeem a given code only once. A second order by the same user with the same code returns `409 promo_code_already_used`, as long as their first order is pending or was paid.
- Each order with a code counts as one redemption, however many tickets it has. The redemption counts from the moment the order is created.
- If the order expires or is cancelled before it is paid, the redemption is released: the count goes down by one, and the user can use the code again. Refunds never release a redemption.
- `max_redemptions` must never be exceeded, and a user must never redeem a code twice, even when many orders with the same code arrive at once.
- The promo code is part of the body for idempotency. The same key with a different code, or with a code where there was none, returns `409 idempotency_conflict`. A replay doesn't count as another redemption.
- Waitlist promotions never use promo codes.

---

## 2. Fees and tax

### New fields

| On | Field | Rules |
|---|---|---|
| Ticket type | `fee_cents` | Service fee per ticket. Integer from 0 to 100,000,000. Defaults to 0. Settable on create and PATCH. |
| Event | `tax_rate_bps` | Tax rate in basis points (1 bp = 0.01%, so 1,300 is 13%). Integer from 0 to 2,500. Defaults to 0. Settable on create and PATCH. |

### What a ticket costs

Each ticket is priced when its order is created, and stores these values, which never change afterwards:

| Field | Value |
|---|---|
| `price_paid_cents` | The ticket type's `price_cents`, minus any promo discount |
| `fee_cents` | The ticket type's `fee_cents`. Promo codes never discount fees. |
| `tax_cents` | (`price_paid_cents` + `fee_cents`) × `tax_rate_bps` / 10,000, rounded to the nearest cent, with halves rounded up |

- A promo discount per ticket is `floor(price_cents × discount_value / 100)` for `percent`, and `min(discount_value, price_cents)` for `amount`. It only applies to tickets of eligible ticket types.
- Orders return `subtotal_cents` (ticket prices before discount), `discount_cents`, `fees_cents`, `tax_cents` and `total_cents`, where `total_cents` = `subtotal_cents` − `discount_cents` + `fees_cents` + `tax_cents`. Each is the sum over the order's tickets.
- An order is free only when its `total_cents` is 0. A ticket with price 0 but a fee is not free.
- Changing a ticket type's price or fee, or an event's tax rate, never changes orders that already exist.
- Public ticket type responses include `fee_cents`, and public event responses include `tax_rate_bps`, so buyers can see the full price before ordering.
- Tickets issued by CSV import cost nothing: price, fee and tax are all 0.

### Refunds

- A refund returns each ticket's `price_paid_cents` + `tax_cents`. Fees are not refunded.
- Cancelling an event refunds everything paid, fees included: `price_paid_cents` + `fee_cents` + `tax_cents` for each ticket.
- Each void ticket records `refunded_cents`, the amount paid back for it.
- A refund's `amount_cents` is the sum of its tickets' `refunded_cents`.

### Ledger

- A payment entry is the order's `total_cents`.
- `summary` gains `fees_cents` and `tax_cents`: the fees and tax that have been charged and not refunded.
- The ledger rules now read: `gross_cents` equals the total of every order that was ever paid, and `refunded_cents` equals the sum of `refunded_cents` over every void ticket. `net_cents` = `gross_cents` − `refunded_cents` as before.

---

## 3. Reserved seats

### Seated ticket types

- A ticket type can be seated. Create it with `seats`: a list of 1 to 5,000 seat labels, instead of `quantity`. Its quantity is the number of seats.
- Labels are 1 to 10 characters: letters, digits and hyphens, such as `A12` or `BAL-3`. They are unique within the ticket type, and orders match them, ignoring case. Responses use the label as it was created.
- Sending both `seats` and `quantity`, or neither, returns 400 (no specific code named).
- Seats can't be changed after the ticket type is created. PATCH with `seats` or `quantity` on a seated ticket type returns 400 (no specific code named).
- Ticket type responses include `seated`: true or false. For seated types, `remaining` is the number of available seats.

### Seat map

| Method and path | Who | Body | Success |
|---|---|---|---|
| `GET /api/events/{eventId}/ticket-types/{ttId}/seats` | Anyone, for published events | (none) | `200` paginated list of `{label, status}` in the order they were created |

`status` is `available`, `held` (in a pending order) or `sold`. Seats freed by a refund, expiry or cancellation are available again, unless the waitlist takes them first.

### Buying seats

- An order line for a seated ticket type sends `seats: ["A1", "A2"]` instead of `quantity`. Its quantity is the number of seats.
- Sending `quantity` for a seated type, `seats` for an unseated one, an unknown label, or the same seat twice in one order returns `400 validation_error`.
- If any requested seat isn't available, nothing is held and the response is `409 seat_unavailable`.
- `max_per_order` counts seats.
- For idempotency, the order of seats in a line doesn't make a body different.
- Each ticket of a seated type has a seat label. Tickets of unseated types have `seat: null`.
- A seat is never held or sold twice. When orders asking for overlapping seats arrive at the same moment, each seat goes to at most one of them, and every request gets a normal response, never a 500 or a timeout.

### Seats and other features

- Waitlist: works as before. A freed seat goes to the first person in line, as a pending order for that seat.
- CSV import: rows for a seated ticket type are invalid and reported in `errors`.
- Transfers: a transferred ticket keeps its seat.
- Check-in, attendee lists and CSV exports show each ticket's seat. The export gains a `seat` column after `ticket_type`.

---

## 4. Ticket transfers

### Endpoints

| Method and path | Who | Body | Success |
|---|---|---|---|
| `POST /api/tickets/{ticketId}/transfer` | The ticket's current holder | `to_email` | `200 {ticket}` |
| `GET /api/tickets/{ticketId}` | The ticket's current holder | (none) | `200 {ticket}` |

The current holder is the authenticated user whose email matches the ticket's `holder_email`, ignoring case. Anyone else gets 404 on both routes, including the buyer once the ticket has been passed on.

### Rules

- Only a valid ticket can be transferred. A void ticket returns `409 ticket_void`. A checked-in ticket returns `409 ticket_checked_in`.
- Transfers are allowed only while the event is published and hasn't started. Otherwise `409 transfer_closed`.
- `to_email` must be a valid email, and different from the current holder's email, otherwise 400 (no specific code named). The recipient doesn't need an account.
- A ticket can be transferred at most 3 times. The fourth attempt returns `409 transfer_limit_reached`.
- A transfer sets `holder_email` to `to_email`, issues a new code, and adds 1 to the ticket's `transfer_count`. The ticket keeps its id, its order, its seat and everything it cost.
- The old code stops working at once. Checking in with it returns 404, like any unknown code.
- The new holder sees the ticket in `GET /api/me/tickets`. The previous holder no longer does.
- A transfer fires a `ticket.transferred` webhook. Its data holds the ticket without its code, plus `from_email` and `to_email`.

### Who sees the code

- After a transfer only the new holder and the org's owners and staff may see the new code.
- `GET /api/orders/{orderId}` and `GET /api/me/orders` still show the buyer every ticket of their order, but without `code` for tickets someone else now holds. Their `holder_email` is shown.
- Attendee lists and CSV exports show the current holder.

### Races

The tests run transfers at the same moment as check-ins, refunds and other transfers of the same ticket. In every case, exactly one action wins, and the others fail as if it had already happened:

- Transfer and check-in with the old code: either the ticket is checked in and the transfer gets `409 ticket_checked_in`, or the ticket is transferred and the check-in gets 404.
- Transfer and refund: either the ticket is void and the transfer gets `409 ticket_void`, or the ticket is transferred and then refunded.
- Two transfers of the same ticket: exactly one succeeds. The other gets 404, because its caller is no longer the holder.

### Refunds of transferred tickets

- Refunds still go to the order's buyer, and work as before. A transferred ticket that is refunded becomes void for its new holder.

### New webhook event type

`ticket.transferred`

---

## 5. New error codes

| Status | Codes |
|---|---|
| 400 | `invalid_promo_code` |
| 409 | `promo_code_taken`, `promo_code_exhausted`, `promo_code_already_used`, `max_redemptions_below_used`, `seat_unavailable`, `transfer_closed`, `transfer_limit_reached` |

Trigger conditions:

- `400 invalid_promo_code` — code doesn't exist for this event, is inactive, is outside its `starts_at`/`ends_at` window, or doesn't apply to any ticket type in the order (same message for all four).
- `409 promo_code_taken` — creating a promo code whose `code` is already used within the event.
- `409 promo_code_exhausted` — code has reached `max_redemptions`.
- `409 promo_code_already_used` — same user redeeming the same code a second time while their first order is pending or was paid.
- `409 max_redemptions_below_used` — PATCH lowering `max_redemptions` below current `redemptions`.
- `409 seat_unavailable` — any requested seat isn't available (nothing held).
- `409 transfer_closed` — transfer attempted while the event is not published or has already started.
- `409 transfer_limit_reached` — fourth transfer attempt on the same ticket.

Existing codes reused in this addendum: `400 validation_error` (seat order-line errors), `409 idempotency_conflict` (same key with a different promo code, or a code where there was none), `409 ticket_void` and `409 ticket_checked_in` (transfer of a void/checked-in ticket, and losing the transfer races), and 404 (non-holder on the transfer and GET-ticket routes, check-in with an old pre-transfer code, the losing caller in a double-transfer race).

Several 400s are stated without a specific error code: another event's ticket type in `ticket_type_ids`; `ends_at` not after `starts_at`; PATCHing a promo code with a non-editable field; sending both or neither of `seats` and `quantity`; PATCHing `seats`/`quantity` on a seated ticket type; invalid or same-as-holder `to_email`. (The original spec's default for unlisted 400s is `validation_error`.)

---

## 6. Changes to existing spec behavior

- **Order creation** (`POST /api/events/{eventId}/orders`) accepts an optional `promo_code` (one per order) and, for seated ticket types, order lines send `seats` instead of `quantity`.
- **Idempotency**: the promo code is part of the body (different code or code-vs-none → `409 idempotency_conflict`); the order of seats in a line doesn't make a body different; a replay doesn't count as another redemption.
- **Order responses** now include `subtotal_cents`, `discount_cents`, `fees_cents`, `tax_cents` and `total_cents` (= `subtotal_cents` − `discount_cents` + `fees_cents` + `tax_cents`).
- **Free orders**: an order is free (created directly as `paid`) only when `total_cents` is 0 — fees and tax now count toward the total, so a price-0 ticket with a fee is not free and requires payment.
- **Tickets** store `price_paid_cents`, `fee_cents`, `tax_cents` at order creation (never change afterwards); seated tickets carry a seat label, unseated have `seat: null`; void tickets record `refunded_cents`; transfers add `transfer_count` and replace the code.
- **Refunds**: a normal refund returns `price_paid_cents` + `tax_cents` (fees not refunded); event cancellation refunds `price_paid_cents` + `fee_cents` + `tax_cents`. A refund's `amount_cents` is the sum of its tickets' `refunded_cents`.
- **Ledger**: a payment entry is the order's `total_cents` (now including fees and tax); `summary` gains `fees_cents` and `tax_cents` (charged and not refunded); `refunded_cents` now equals the sum of `refunded_cents` over every void ticket; `gross_cents` = total of every order ever paid; `net_cents` = `gross_cents` − `refunded_cents`.
- **Events**: gain `tax_rate_bps` (0–2,500, default 0, settable on create and PATCH), shown in public event responses.
- **Ticket types**: gain `fee_cents` (0–100,000,000, default 0, settable on create and PATCH, shown in public responses) and `seated` (true/false); for seated types `remaining` = number of available seats; seated types are created with `seats` (1–5,000 labels) instead of `quantity`; `seats`/`quantity` are not patchable on seated types.
- **CSV import**: tickets cost nothing (price, fee, tax all 0); rows for a seated ticket type are invalid and reported in `errors`.
- **CSV export**: gains a `seat` column after `ticket_type`; shows the current holder.
- **Check-in / attendee lists**: show each ticket's seat and current holder; check-in with a pre-transfer code returns 404.
- **`GET /api/orders/{orderId}` / `GET /api/me/orders`**: the buyer still sees all their order's tickets, but `code` is omitted for tickets now held by someone else; `holder_email` is shown.
- **`GET /api/me/tickets`**: follows the current holder — the new holder sees a transferred ticket, the previous holder no longer does.
- **Waitlist**: promotions never use promo codes; for seated types, a freed seat goes to the first person in line as a pending order for that specific seat.
- **Webhooks**: new event type `ticket.transferred` (data: ticket without code + `from_email` + `to_email`).

---

## 7. Numbers, limits and constraints (collected)

- Promo `code`: 4–32 characters (letters, digits, hyphens), case-insensitive match, returned in upper case, unique within the event.
- `discount_value`: 1–100 for `percent`; at least 1 (cents) for `amount`.
- `max_redemptions`: integer ≥ 1, or null (unlimited). One redemption per user per code; one redemption per order (counted at creation); released only on expiry/cancel before payment; never released by refunds.
- `fee_cents` (ticket type): integer 0–100,000,000, default 0.
- `tax_rate_bps` (event): integer 0–2,500, default 0; 1 bp = 0.01%; 1,300 = 13%.
- Tax per ticket: (`price_paid_cents` + `fee_cents`) × `tax_rate_bps` / 10,000, rounded to nearest cent, halves up.
- Percent discount per ticket: `floor(price_cents × discount_value / 100)`; amount discount per ticket: `min(discount_value, price_cents)`.
- Seats: 1–5,000 labels per seated ticket type; label 1–10 characters (letters, digits, hyphens), unique within the ticket type, matched ignoring case, returned as created; `max_per_order` counts seats.
- Transfers: at most 3 per ticket; `transfer_count` increments by 1 per transfer; `to_email` must be a valid email different from the current holder's; recipient needs no account; only while the event is published and not started.

---

## 8. Ambiguities / unspecified points in the text

- Several 400s are stated without a specific error code (listed in §5). The original spec's default for unlisted 400s is `validation_error`, but the addendum itself does not say so.
- `promo_code_already_used` scope: "as long as their first order is pending or was paid" — not explicit whether "was paid" includes orders later fully/partially refunded. The release rule ("refunds never release a redemption") implies a paid-then-refunded order still blocks reuse.
- Promo code uniqueness vs case: matching is case-insensitive and codes are returned in upper case, but the addendum does not explicitly state whether uniqueness is case-insensitive (i.e., whether `abc1` and `ABC1` conflict).
- `max_redemptions` omitted: null means unlimited; whether omitting the field is identical to null is implied but not stated.
- One-sided promo window: if only one of `starts_at`/`ends_at` is set, whether the other side is open-ended is not stated. Whether PATCH can set `ends_at` to null (remove the end) is not stated. Whether `max_redemptions` can be raised freely is not stated (only lowering-below-used is addressed).
- Promo codes on cancelled events: the addendum does not say whether promo codes can be created/edited on a cancelled event. What happens to redemptions when an event is cancelled is not stated.
- Upper bound for `amount` discount: `discount_value` for `amount` has a minimum of 1 cent but no stated maximum (the per-ticket discount is capped by `min(discount_value, price_cents)`).
- Seat-label duplicates at creation: labels must be unique within the ticket type, but the error for a creation list containing duplicates is not specified.
- Seat map on non-published events: "Anyone, for published events" — behavior for draft/cancelled events (presumably 404 per the original spec's public-route rule) is not stated in the addendum.
- `transfer_count` initial value: transfers add 1 to `transfer_count`; the starting value (presumably 0) is not stated.
- Transferring complimentary (CSV-imported) tickets: not addressed; the rules speak only of "a valid ticket" and its current holder.
- `summary` fee/tax accounting: `fees_cents`/`tax_cents` are "charged and not refunded" — the addendum does not spell out per-path accounting beyond that phrase.
- `GET /api/tickets/{ticketId}` is listed as an endpoint for the current holder; the addendum does not say whether it is new or already existed.
