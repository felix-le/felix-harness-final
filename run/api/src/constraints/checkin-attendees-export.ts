import type { ConstraintMap } from '../constraints.js';

// J9 adds no table; the check-in invariant (I7) is tickets_checkin_chk, mapped in constraints/orders-create.ts.
const map: ConstraintMap = {};
export default map;
