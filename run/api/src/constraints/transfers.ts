import type { ConstraintMap } from '../constraints.js';

// J25: backstop only; the conditional UPDATE in tickets/transfer.ts answers transfer_limit_reached before it can fire.
const map: ConstraintMap = {
  tk_transfer_ck: { status: 409, code: 'transfer_limit_reached' },
};
export default map;
