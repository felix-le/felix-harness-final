// Team access rules (twist 1). Pure SQL predicates plus small lookups; every query filters by org.
// Words: a user COVERS an event if it has no team, or the user is in no team of the org (rule 3), or the event's team
// is in the subtree of a team the user belongs to. A user LEADS an event if its team is in the subtree of a team the
// user leads (never an event without a team). Owners bypass both (callers check the org role first).
import type { Tx } from '../db.js';
import { pool } from '../db.js';

type Db = Tx | typeof pool;

/** `ev`: alias of the events table in the caller's query; `org`, `usr`: SQL expressions (e.g. `$1`, `$2`). */
const ancestorMemberSql = (ev: string, org: string, usr: string, leadOnly: boolean) =>
  `WITH RECURSIVE anc(id, parent_team_id) AS (
     SELECT t.id, t.parent_team_id FROM teams t WHERE t.id = ${ev}.team_id
     UNION ALL SELECT p.id, p.parent_team_id FROM teams p JOIN anc ON p.id = anc.parent_team_id)
   SELECT 1 FROM anc JOIN team_members am ON am.team_id = anc.id AND am.org_id = ${org} AND am.user_id = ${usr}${leadOnly ? ` AND am.role = 'lead'` : ''}`;

/** Restricted-staff predicate (rule 3 + 4 + 7). Not applied to owners. */
export const coveredEventSql = (ev: string, org: string, usr: string) =>
  `(${ev}.team_id IS NULL
    OR NOT EXISTS (SELECT 1 FROM team_members cm WHERE cm.org_id = ${org} AND cm.user_id = ${usr})
    OR EXISTS (${ancestorMemberSql(ev, org, usr, false)}))`;

/** Lead predicate: the event has a team and the user leads it or one of its ancestors. */
export const ledEventSql = (ev: string, org: string, usr: string) =>
  `(${ev}.team_id IS NOT NULL AND EXISTS (${ancestorMemberSql(ev, org, usr, true)}))`;

export async function leadsAnyTeam(db: Db, orgId: string, userId: string): Promise<boolean> {
  const { rowCount } = await db.query(`SELECT 1 FROM team_members WHERE org_id = $1 AND user_id = $2 AND role = 'lead' LIMIT 1`, [orgId, userId]);
  return !!rowCount;
}

/** The user leads the team or one of its ancestors (the lead's subtree contains the team). */
export async function leadsOnPath(db: Db, orgId: string, userId: string, teamId: string): Promise<boolean> {
  const { rowCount } = await db.query(
    `WITH RECURSIVE anc(id, parent_team_id) AS (
       SELECT t.id, t.parent_team_id FROM teams t WHERE t.id = $3 AND t.org_id = $1
       UNION ALL SELECT p.id, p.parent_team_id FROM teams p JOIN anc ON p.id = anc.parent_team_id WHERE p.org_id = $1)
     SELECT 1 FROM anc JOIN team_members m ON m.team_id = anc.id AND m.org_id = $1 AND m.user_id = $2 AND m.role = 'lead' LIMIT 1`,
    [orgId, userId, teamId],
  );
  return !!rowCount;
}

/** D53: the target is in a team inside the union of the subtrees of all teams the lead leads. */
export async function targetInLeadUnion(db: Db, orgId: string, leadId: string, targetId: string): Promise<boolean> {
  const { rowCount } = await db.query(
    `WITH RECURSIVE sub(id) AS (
       SELECT l.team_id FROM team_members l WHERE l.org_id = $1 AND l.user_id = $2 AND l.role = 'lead'
       UNION SELECT t.id FROM teams t JOIN sub ON t.parent_team_id = sub.id WHERE t.org_id = $1)
     SELECT 1 FROM team_members m JOIN sub ON sub.id = m.team_id WHERE m.org_id = $1 AND m.user_id = $3 LIMIT 1`,
    [orgId, leadId, targetId],
  );
  return !!rowCount;
}
