import type { ConstraintMap } from '../constraints.js';

const I = { status: 500, code: 'internal' };
const V = { status: 400, code: 'validation_error' };
const NF = { status: 404, code: 'not_found' };

const map: ConstraintMap = {
  events_pkey: I,
  events_seq_key: I,
  events_org_id_fkey: NF,
  events_status_chk: I,
  events_times_chk: V,
  ticket_types_pkey: I,
  ticket_types_seq_key: I,
  ticket_types_event_id_fkey: NF,
  tt_price_chk: V,
  tt_qty_chk: V,
  tt_max_chk: V,
  tt_window_chk: V,
  tt_sold_chk: { status: 409, code: 'sold_out' },
  orders_pkey: I,
  orders_seq_key: I,
  orders_user_id_fkey: NF,
  orders_event_id_fkey: NF,
  orders_org_id_fkey: NF,
  orders_status_chk: I,
  orders_total_chk: I,
  orders_source_chk: I,
  order_items_pkey: I,
  order_items_order_id_fkey: NF,
  order_items_ticket_type_id_fkey: NF,
  oi_qty_chk: V,
};
export default map;
