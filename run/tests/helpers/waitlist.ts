import { request } from './http.js';
import { pool } from './db.js';
import { mkUser } from './orgs.js';

const base = (eventId: string, ttId: string) => `/api/events/${eventId}/ticket-types/${ttId}/waitlist`;
export const joinWl = (u: string, token: string | undefined, eventId: string, ttId: string) => request(u, 'POST', base(eventId, ttId), { token });
export const leaveWl = (u: string, token: string | undefined, eventId: string, ttId: string) => request(u, 'DELETE', base(eventId, ttId), { token });
export const meWl = (u: string, token: string | undefined, eventId: string, ttId: string) => request(u, 'GET', `${base(eventId, ttId)}/me`, { token });

export async function mkWaiter(u: string, eventId: string, ttId: string) {
  const w = await mkUser(u);
  const r = await joinWl(u, w.token, eventId, ttId);
  return { ...w, join: r };
}

export const ordersOf = async (userId: string) =>
  (await pool.query(`SELECT id, status, source, total_cents, expires_at FROM orders WHERE user_id = $1 ORDER BY seq`, [userId])).rows;
export const wlCount = async (ttId: string) =>
  Number((await pool.query(`SELECT count(*) AS n FROM waitlist_entries WHERE ticket_type_id = $1`, [ttId])).rows[0].n);
export const expireNow = (orderId: string) =>
  pool.query(`UPDATE orders SET expires_at = now() - interval '1 second' WHERE id = $1`, [orderId]);

/** Poll up to 2 s (M9) for a condition. */
export async function until(f: () => Promise<boolean>, ms = 2000) {
  const end = Date.now() + ms;
  while (Date.now() < end && !(await f())) await new Promise((r) => setTimeout(r, 50));
}
