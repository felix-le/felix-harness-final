import type { ConstraintMap } from '../constraints.js';

const map: ConstraintMap = {
  users_pkey: { status: 500, code: 'internal' },
  users_seq_key: { status: 500, code: 'internal' },
  users_email_lc_key: { status: 409, code: 'email_taken' },
  sessions_pkey: { status: 500, code: 'internal' },
  sessions_user_id_fkey: { status: 500, code: 'internal' },
};
export default map;
