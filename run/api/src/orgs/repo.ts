// Org repository. Every query is scoped by membership of the calling user (hard rule 6): a non-member
// gets "no row", which routes turn into 404, the same as an unknown org.
import { pool, type Tx } from '../db.js';

export type Role = 'owner' | 'staff';
type Db = Tx | typeof pool;

const ORG_ID_RE = /^org_[A-Za-z0-9_-]{22}$/;
const USR_ID_RE = /^usr_[A-Za-z0-9_-]{22}$/;
/** Malformed ids are 404 and never reach SQL. */
export const isOrgId = (s: string) => ORG_ID_RE.test(s);
export const isUserId = (s: string) => USR_ID_RE.test(s);

export const toOrg = (r: any) => ({ id: r.id, name: r.name, slug: r.slug, created_at: r.created_at.toISOString() });
export const toMember = (r: any) => ({
  user: { id: r.u_id, email: r.u_email, name: r.u_name, created_at: r.u_created_at.toISOString() },
  role: r.role as Role,
});

const MEMBER_COLS = `u.id AS u_id, u.email AS u_email, u.name AS u_name, u.created_at AS u_created_at, m.role, m.seq`;

export async function createOrg(tx: Tx, id: string, name: string, slug: string, ownerId: string) {
  const { rows } = await tx.query(`INSERT INTO orgs (id, name, slug) VALUES ($1, $2, $3) RETURNING id, name, slug, created_at`, [id, name, slug]);
  await tx.query(`INSERT INTO memberships (org_id, user_id, role) VALUES ($1, $2, 'owner')`, [id, ownerId]);
  return rows[0];
}

export async function listOrgsFor(userId: string, afterSeq: number | null, limitPlus1: number) {
  const { rows } = await pool.query(
    `SELECT o.id, o.name, o.slug, o.created_at, m.role, m.seq
       FROM memberships m JOIN orgs o ON o.id = m.org_id
      WHERE m.user_id = $1 AND ($2::bigint IS NULL OR m.seq > $2)
      ORDER BY m.seq LIMIT $3`,
    [userId, afterSeq, limitPlus1],
  );
  return rows;
}

/** The org and the caller's role, or null when the org is unknown or the caller is not a member. */
export async function getOrgFor(db: Db, orgId: string, userId: string) {
  const { rows } = await db.query(
    `SELECT o.id, o.name, o.slug, o.created_at, m.role
       FROM orgs o JOIN memberships m ON m.org_id = o.id AND m.user_id = $2
      WHERE o.id = $1`,
    [orgId, userId],
  );
  return rows[0] ?? null;
}

/** Same as getOrgFor but locks the org row (serialises owner changes: I8). Call inside a transaction. */
export async function lockOrgFor(tx: Tx, orgId: string, userId: string): Promise<{ role: Role } | null> {
  const lock = await tx.query(
    `SELECT o.id FROM orgs o JOIN memberships m ON m.org_id = o.id AND m.user_id = $2 WHERE o.id = $1 FOR NO KEY UPDATE OF o`,
    [orgId, userId],
  );
  if (!lock.rowCount) return null;
  const { rows } = await tx.query(`SELECT role FROM memberships WHERE org_id = $1 AND user_id = $2`, [orgId, userId]);
  return rows[0] ?? null;
}

export async function listMembers(orgId: string, afterSeq: number | null, limitPlus1: number) {
  const { rows } = await pool.query(
    `SELECT ${MEMBER_COLS} FROM memberships m JOIN users u ON u.id = m.user_id
      WHERE m.org_id = $1 AND ($2::bigint IS NULL OR m.seq > $2)
      ORDER BY m.seq LIMIT $3`,
    [orgId, afterSeq, limitPlus1],
  );
  return rows;
}

export async function findUserByEmail(db: Db, emailLc: string): Promise<string | null> {
  const { rows } = await db.query(`SELECT id FROM users WHERE email_lc = $1`, [emailLc]);
  return rows[0]?.id ?? null;
}

export async function addMember(tx: Tx, orgId: string, userId: string, role: Role) {
  await tx.query(`INSERT INTO memberships (org_id, user_id, role) VALUES ($1, $2, $3)`, [orgId, userId, role]);
  return memberRow(tx, orgId, userId);
}

export async function memberRow(db: Db, orgId: string, userId: string) {
  const { rows } = await db.query(
    `SELECT ${MEMBER_COLS} FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = $1 AND m.user_id = $2`,
    [orgId, userId],
  );
  return rows[0] ?? null;
}

export async function ownerCount(tx: Tx, orgId: string): Promise<number> {
  const { rows } = await tx.query(`SELECT count(*)::int AS n FROM memberships WHERE org_id = $1 AND role = 'owner'`, [orgId]);
  return rows[0].n;
}

export const setRole = (tx: Tx, orgId: string, userId: string, role: Role) =>
  tx.query(`UPDATE memberships SET role = $3 WHERE org_id = $1 AND user_id = $2`, [orgId, userId, role]);

export const removeMember = (tx: Tx, orgId: string, userId: string) =>
  tx.query(`DELETE FROM memberships WHERE org_id = $1 AND user_id = $2`, [orgId, userId]);
