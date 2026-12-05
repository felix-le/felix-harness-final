import type { ConstraintMap } from '../constraints.js';

const I = { status: 500, code: 'internal' };

const map: ConstraintMap = {
  ledger_entries_pkey: I,
  ledger_entries_seq_key: I,
  ledger_entries_org_id_fkey: I,
  ledger_entries_order_id_fkey: I,
  ledger_type_chk: I,
  ledger_amount_chk: I,
};
export default map;
