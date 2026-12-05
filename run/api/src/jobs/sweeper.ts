// Materialises expiry (D23, I26): correctness never depends on it; every request path checks expires_at exactly.
import { pool, withTx } from '../db.js';
import { onStart, onStop } from '../hooks.js';
import { expireDue } from '../orders/expiry.js';
import { runLoop, type LoopHandle } from './loop.js';

export async function sweepOnce(): Promise<number> {
  const { rows } = await pool.query(
    `SELECT DISTINCT oi.ticket_type_id FROM order_items oi JOIN orders o ON o.id = oi.order_id
      WHERE o.status = 'pending' AND o.expires_at <= clock_timestamp() LIMIT 200`,
  );
  const ids = rows.map((r: any) => r.ticket_type_id as string).sort();
  if (!ids.length) return 0;
  return withTx(async (tx) => {
    await tx.query(`SELECT id FROM ticket_types WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE`, [ids]);
    return (await expireDue(tx, ids)).length;
  });
}

export const startSweeper = (intervalMs = 500): LoopHandle => runLoop('order-sweeper', async () => void (await sweepOnce()), intervalMs);

let handle: LoopHandle | null = null;
onStart(() => {
  handle ??= startSweeper();
});
onStop(() => {
  handle?.stop();
  handle = null;
});
