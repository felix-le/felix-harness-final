import type { ConstraintMap } from '../constraints.js';

const I = { status: 500, code: 'internal' };
const NF = { status: 404, code: 'not_found' };

const map: ConstraintMap = {
  tickets_pkey: I,
  tickets_seq_key: I,
  tickets_order_id_fkey: NF,
  tickets_event_id_fkey: NF,
  tickets_ticket_type_id_fkey: NF,
  tickets_code_key: I,
  tickets_status_chk: I,
  tickets_price_chk: I,
  tickets_checkin_chk: I,
  idempotency_keys_pkey: { status: 409, code: 'idempotency_conflict' },
  idempotency_keys_user_id_fkey: NF,
};
export default map;
