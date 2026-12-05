import type { ConstraintMap } from '../constraints.js';

const I = { status: 500, code: 'internal' };

const map: ConstraintMap = {
  refunds_pkey: I,
  refunds_seq_key: I,
  refunds_org_id_fkey: I,
  refunds_order_id_fkey: I,
  refunds_amount_chk: I,
  refunds_reason_chk: I,
  refund_tickets_pkey: { status: 409, code: 'already_refunded' },
  refund_tickets_refund_id_fkey: I,
  refund_tickets_ticket_id_fkey: I,
};
export default map;
