// Fixtures for tests/webhook-delivery.test.ts: a recording receiver and a seeded org + webhook + outbox event.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createHmac } from 'node:crypto';
import { request } from './http.js';
import { mkUser, mkOrg } from './orgs.js';
import { mkWebhook } from './webhook-registry.js';
import { withTx } from '../../api/src/db.js';
import { emit } from '../../api/src/outbox-stub.js';

export type Hit = { at: number; headers: http.IncomingHttpHeaders; raw: Buffer; url: string };
export type Receiver = { url: string; port: number; hits: Hit[]; close: () => Promise<void> };
export type Handler = (req: http.IncomingMessage, res: http.ServerResponse, n: number) => void;

export async function startReceiver(handler: Handler = (_q, res) => res.writeHead(200).end('ok')): Promise<Receiver> {
  const hits: Hit[] = [];
  const server = http.createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on('data', (d: Buffer) => parts.push(d));
    req.on('end', () => {
      hits.push({ at: Date.now(), headers: req.headers, raw: Buffer.concat(parts), url: req.url ?? '' });
      handler(req, res, hits.length);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}/hook`,
    port,
    hits,
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}

export const sign = (secret: string, ts: string, raw: Buffer | string) => 'sha256=' + createHmac('sha256', secret).update(`${ts}.`).update(raw).digest('hex');

export async function seed(baseUrl: string, url: string, events = ['order.paid']) {
  const owner = await mkUser(baseUrl);
  const { org } = await mkOrg(baseUrl, owner.token);
  const w = await mkWebhook(baseUrl, owner.token, org.id, url, events);
  return { owner, org, webhook: w.body.webhook as { id: string }, secret: w.body.secret as string };
}

export const fire = (orgId: string, type = 'order.paid') =>
  withTx((tx) => emit(tx, orgId, type, { order: { id: 'ord_test', total_cents: 100 }, tickets: [{ id: 'tkt_1' }] }));

export async function deliveries(baseUrl: string, token: string, orgId: string, webhookId: string) {
  const r = await request(baseUrl, 'GET', `/api/orgs/${orgId}/webhooks/${webhookId}/deliveries`, { token });
  return (r.body?.items ?? []) as { attempt: number; status_code: number | null; event_id: string }[];
}

export async function waitFor(fn: () => boolean | Promise<boolean>, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  for (;;) {
    if (await fn()) return true;
    if (Date.now() > end) return false;
    await new Promise((r) => setTimeout(r, 50));
  }
}
