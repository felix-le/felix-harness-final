import type { ConstraintMap } from '../constraints.js';

const I = { status: 500, code: 'internal' };

const map: ConstraintMap = {
  waitlist_entries_pkey: I,
  waitlist_entries_seq_key: I,
  waitlist_entries_ticket_type_id_fkey: I,
  waitlist_entries_user_id_fkey: I,
  waitlist_tt_user_key: { status: 409, code: 'already_on_waitlist' },
};
export default map;
