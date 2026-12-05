// Team repository. Every query carries the org id (hard rule 6); callers hold lockOrgFor first (D51).
import type { Tx } from '../db.js';
import { pool } from '../db.js';

type Db = Tx | typeof pool;
const TEAM_ID_RE = /^team_[A-Za-z0-9_-]{22}$/;
export const isTeamId = (s: string) => TEAM_ID_RE.test(s);

export const toTeam = (r: any) => ({
  id: r.id as string,
  org_id: r.org_id as string,
  name: r.name as string,
  parent_team_id: (r.parent_team_id ?? null) as string | null,
  created_at: r.created_at.toISOString() as string,
});
const COLS = `id, seq, org_id, name, parent_team_id, depth, created_at`;

export async function getTeam(db: Db, orgId: string, teamId: string) {
  if (!isTeamId(teamId)) return null;
  const { rows } = await db.query(`SELECT ${COLS} FROM teams WHERE id = $1 AND org_id = $2`, [teamId, orgId]);
  return rows[0] ?? null;
}

export async function listTeams(orgId: string, afterSeq: number | null, limitPlus1: number) {
  const { rows } = await pool.query(
    `SELECT ${COLS} FROM teams WHERE org_id = $1 AND ($2::bigint IS NULL OR seq > $2) ORDER BY seq LIMIT $3`,
    [orgId, afterSeq, limitPlus1],
  );
  return rows;
}

export async function insertTeam(tx: Tx, id: string, orgId: string, name: string, parentId: string | null, depth: number) {
  const { rows } = await tx.query(
    `INSERT INTO teams (id, org_id, name, parent_team_id, depth) VALUES ($1, $2, $3, $4, $5) RETURNING ${COLS}`,
    [id, orgId, name, parentId, depth],
  );
  return rows[0];
}

/** The team and all its descendants with their stored depth. */
export async function subtree(db: Db, orgId: string, teamId: string): Promise<Array<{ id: string; depth: number }>> {
  const { rows } = await db.query(
    `WITH RECURSIVE s(id, depth) AS (
       SELECT id, depth FROM teams WHERE id = $1 AND org_id = $2
       UNION ALL SELECT t.id, t.depth FROM teams t JOIN s ON t.parent_team_id = s.id WHERE t.org_id = $2)
     SELECT id, depth FROM s`,
    [teamId, orgId],
  );
  return rows;
}

export async function setName(tx: Tx, orgId: string, teamId: string, name: string) {
  await tx.query(`UPDATE teams SET name = $3 WHERE id = $1 AND org_id = $2`, [teamId, orgId, name]);
}

/** Re-parent a team; every team of its subtree moves by `delta` levels, in the same transaction. */
export async function moveTeam(tx: Tx, orgId: string, teamId: string, parentId: string | null, ids: string[], delta: number) {
  await tx.query(`UPDATE teams SET depth = depth + $3::int WHERE org_id = $1 AND id = ANY($2::text[])`, [orgId, ids, delta]);
  await tx.query(`UPDATE teams SET parent_team_id = $3 WHERE id = $1 AND org_id = $2`, [teamId, orgId, parentId]);
}

export async function hasChildrenOrEvents(tx: Tx, orgId: string, teamId: string): Promise<boolean> {
  const c = await tx.query(`SELECT 1 FROM teams WHERE parent_team_id = $1 AND org_id = $2 LIMIT 1`, [teamId, orgId]);
  if (c.rowCount) return true;
  const e = await tx.query(`SELECT 1 FROM events WHERE team_id = $1 AND org_id = $2 LIMIT 1`, [teamId, orgId]);
  return !!e.rowCount;
}

export const deleteTeam = (tx: Tx, orgId: string, teamId: string) => tx.query(`DELETE FROM teams WHERE id = $1 AND org_id = $2`, [teamId, orgId]);

export async function listTeamMembers(orgId: string, teamId: string, afterSeq: number | null, limitPlus1: number) {
  const { rows } = await pool.query(
    `SELECT u.id AS u_id, u.email AS u_email, u.name AS u_name, u.created_at AS u_created_at, m.role, m.seq
       FROM team_members m JOIN users u ON u.id = m.user_id
      WHERE m.team_id = $1 AND m.org_id = $2 AND ($3::bigint IS NULL OR m.seq > $3)
      ORDER BY m.seq LIMIT $4`,
    [teamId, orgId, afterSeq, limitPlus1],
  );
  return rows;
}

/** D52: lock the target's org membership row, then the caller may count its teams. */
export async function lockMembership(tx: Tx, orgId: string, userId: string): Promise<boolean> {
  const { rowCount } = await tx.query(`SELECT 1 FROM memberships WHERE org_id = $1 AND user_id = $2 FOR UPDATE`, [orgId, userId]);
  return !!rowCount;
}

export async function isTeamMember(db: Db, orgId: string, teamId: string, userId: string): Promise<boolean> {
  const { rowCount } = await db.query(`SELECT 1 FROM team_members WHERE team_id = $1 AND org_id = $2 AND user_id = $3`, [teamId, orgId, userId]);
  return !!rowCount;
}

export async function teamCountOf(tx: Tx, orgId: string, userId: string): Promise<number> {
  const { rows } = await tx.query(`SELECT count(*)::int AS n FROM team_members WHERE org_id = $1 AND user_id = $2`, [orgId, userId]);
  return rows[0].n;
}

export const insertTeamMember = (tx: Tx, orgId: string, teamId: string, userId: string, role: 'lead' | 'member') =>
  tx.query(`INSERT INTO team_members (team_id, org_id, user_id, role) VALUES ($1, $2, $3, $4)`, [teamId, orgId, userId, role]);

export const deleteTeamMember = (tx: Tx, orgId: string, teamId: string, userId: string) =>
  tx.query(`DELETE FROM team_members WHERE team_id = $1 AND org_id = $2 AND user_id = $3`, [teamId, orgId, userId]);
