import type { ConstraintMap } from '../constraints.js';

const I = { status: 500, code: 'internal' };
const V = { status: 400, code: 'validation_error' };

// tk_amounts, tk_refunded_le, ord_total_identity, oi_amounts_chk: a failure is a bug (proved unreachable by X92/X94).
const map: ConstraintMap = {
  tt_fee_range: V,
  ev_tax_range: V,
  oi_amounts_chk: I,
  tk_amounts: I,
  tk_refunded_le: I,
  ord_total_identity: I,
};
export default map;
