import type { ConstraintMap } from '../constraints.js';

const I = { status: 500, code: 'internal' };
const V = { status: 400, code: 'validation_error' };

const map: ConstraintMap = {
  promo_codes_pkey: I,
  promo_codes_seq_key: I,
  promo_codes_event_id_fkey: I,
  promo_type_ck: V,
  promo_value_ck: V,
  promo_max_ck: V,
  promo_redemptions_ck: I,
  promo_event_code_lc: { status: 409, code: 'promo_code_taken' },
  promo_window_ck: V,
  promo_pct_range: V,
  promo_cap_ck: { status: 409, code: 'promo_code_exhausted' },
  promo_redemptions_live_user: { status: 409, code: 'promo_code_already_used' },
  orders_promo_id_fkey: I,
  promo_redemptions_pkey: I,
  promo_redemptions_order_id_key: I,
  promo_redemptions_order_id_fkey: I,
  promo_redemptions_promo_id_fkey: I,
  promo_redemptions_user_id_fkey: I,
};
export default map;
