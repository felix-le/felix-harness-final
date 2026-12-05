import type { ConstraintMap } from '../constraints.js';

// Pre-checks give 404 first; the FK entries only matter for races (mapError turns 23503 into 404 not_found).
const map: ConstraintMap = {
  teams_pkey: { status: 500, code: 'internal' },
  teams_seq_key: { status: 500, code: 'internal' },
  teams_id_org_key: { status: 500, code: 'internal' },
  teams_org_id_fkey: { status: 404, code: 'not_found' },
  teams_name_chk: { status: 400, code: 'validation_error' },
  teams_depth_chk: { status: 400, code: 'team_too_deep' },
  teams_no_self_parent_chk: { status: 400, code: 'team_cycle' },
  teams_parent_fk: { status: 409, code: 'team_not_empty' },
  team_members_pkey: { status: 409, code: 'already_member' },
  team_members_seq_key: { status: 500, code: 'internal' },
  team_members_role_chk: { status: 400, code: 'validation_error' },
  team_members_team_fk: { status: 404, code: 'not_found' },
  team_members_membership_fk: { status: 404, code: 'not_found' },
  events_team_fk: { status: 409, code: 'team_not_empty' },
};
export default map;
