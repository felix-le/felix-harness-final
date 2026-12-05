// Webhook delivery worker (I13). Claim = one atomic UPDATE with FOR UPDATE SKIP LOCKED and a lease stored in the row,
// so two loops, or a restart after a crash, never POST the same attempt twice. attempts is incremented at claim:
// a crash costs an attempt, never adds one (<= 5 in total).
import { pool, withTx } from '../db.js';
import { config } from '../config.js';
import { newId } from '../ids.js';
import { runLoop } from '../jobs/loop.js';
import { onStart, onStop } from '../hooks.js';
import { deliver, backoffSeconds, MAX_ATTEMPTS } from './delivery.js';

const LEASE_SECONDS = 15; // longer than the 5 s deadline plus the DB write
export type Claimed = { event_id: string; webhook_id: string; attempt: number };
export type WorkerHandle = { stop: () => void };

export async function claimDue(limit = 10): Promise<Claimed[]> {
  const { rows } = await pool.query<Claimed>(
    `UPDATE webhook_jobs j
        SET attempts = j.attempts + 1, lease_until = now() + make_interval(secs => $2::double precision)
       FROM (SELECT event_id, webhook_id FROM webhook_jobs
              WHERE status = 'pending' AND attempts < $3 AND next_attempt_at <= now()
                AND (lease_until IS NULL OR lease_until < now())
              ORDER BY next_attempt_at, event_id
              LIMIT $1 FOR UPDATE SKIP LOCKED) c
      WHERE j.event_id = c.event_id AND j.webhook_id = c.webhook_id
  RETURNING j.event_id, j.webhook_id, j.attempts AS attempt`,
    [limit, LEASE_SECONDS, MAX_ATTEMPTS],
  );
  return rows;
}

/** A crash during the last attempt leaves attempts = 5 and an expired lease: close the job. */
async function sweepExhausted(): Promise<void> {
  await pool.query(
    `UPDATE webhook_jobs SET status = 'failed', lease_until = NULL
      WHERE status = 'pending' AND attempts >= $1 AND (lease_until IS NULL OR lease_until < now())`,
    [MAX_ATTEMPTS],
  );
}

async function processOne(c: Claimed): Promise<void> {
  const { rows } = await pool.query<{ url: string; secret: string; payload: string; type: string }>(
    `SELECT w.url, w.secret, e.payload, e.type FROM webhooks w, webhook_events e WHERE w.id = $1 AND e.id = $2`,
    [c.webhook_id, c.event_id],
  );
  if (rows.length === 0) return; // webhook deleted meanwhile: job is gone by cascade
  const r = rows[0];
  const res = await deliver(r.url, r.secret, r.payload);
  const status = res.ok ? 'delivered' : c.attempt >= MAX_ATTEMPTS ? 'failed' : 'pending';
  const wait = backoffSeconds(c.attempt, config.webhookRetryBaseSeconds);
  await withTx(async (tx) => {
    // guarded by the attempt number we claimed: a stale worker whose lease expired changes nothing
    const u = await tx.query(
      `UPDATE webhook_jobs
          SET status = $3, lease_until = NULL,
              next_attempt_at = CASE WHEN $3 = 'pending' THEN now() + make_interval(secs => $5::double precision) ELSE next_attempt_at END
        WHERE event_id = $1 AND webhook_id = $2 AND status = 'pending' AND attempts = $4`,
      [c.event_id, c.webhook_id, status, c.attempt, wait],
    );
    if (u.rowCount === 0) return;
    await tx.query(
      `INSERT INTO webhook_deliveries (id, webhook_id, event_id, type, attempt, status_code, error) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [newId('dlv'), c.webhook_id, c.event_id, r.type, c.attempt, res.statusCode, res.error],
    );
  });
}

const MAX_IN_FLIGHT = 50;
const BATCH = 10;
let inFlight = 0;

/** Claims due jobs and starts each one independently (never awaited here), so a receiver that hangs for the 5 s
 *  deadline cannot hold back other jobs or the next poll. Keeps claiming while a full batch comes back. */
export async function tick(): Promise<void> {
  await sweepExhausted();
  for (;;) {
    const room = MAX_IN_FLIGHT - inFlight;
    if (room <= 0) return;
    const limit = Math.min(BATCH, room);
    const claimed = await claimDue(limit);
    for (const c of claimed) {
      inFlight++;
      processOne(c)
        .catch((err) => console.error({ loop: 'webhook-worker', err: String(err?.message ?? err) }, 'delivery failed'))
        .finally(() => {
          inFlight--;
        });
    }
    if (claimed.length < limit) return;
  }
}

export function startWorker(intervalMs = 500): WorkerHandle {
  return runLoop('webhook-worker', tick, intervalMs);
}

let handle: WorkerHandle | undefined;
onStart(() => {
  handle ??= startWorker(500);
});
onStop(() => {
  handle?.stop();
  handle = undefined;
});
