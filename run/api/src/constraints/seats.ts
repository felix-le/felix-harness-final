import type { ConstraintMap } from '../constraints.js';

const I = { status: 500, code: 'internal' };

// seats_tt_label_lc is a unique index (lower(label)); create checks duplicates first, the index is the backstop (400).
const map: ConstraintMap = {
  seats_pkey: I,
  seats_ticket_type_id_fkey: I,
  seats_status_ck: I,
  seats_order_id_fkey: I,
  seats_ticket_id_fkey: I,
  seats_tt_seq: I,
  seats_state_ck: I,
  seats_tt_label_lc: { status: 400, code: 'validation_error' },
};
export default map;
