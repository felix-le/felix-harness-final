import type { ConstraintMap } from '../constraints.js';

const map: ConstraintMap = {
  orgs_pkey: { status: 500, code: 'internal' },
  orgs_seq_key: { status: 500, code: 'internal' },
  orgs_slug_key: { status: 409, code: 'slug_taken' },
  orgs_slug_chk: { status: 400, code: 'validation_error' },
  memberships_pkey: { status: 409, code: 'already_member' },
  memberships_seq_key: { status: 500, code: 'internal' },
  memberships_org_id_fkey: { status: 404, code: 'not_found' },
  memberships_user_id_fkey: { status: 404, code: 'not_found' },
  memberships_role_chk: { status: 400, code: 'validation_error' },
};
export default map;
