// Request client for maker tests: starts the real app on a random port and talks plain HTTP,
// so framework behaviour (413 drain, header limits, chunked bodies) is tested on the wire.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../api/src/app.js';

export type TestServer = { app: FastifyInstance; baseUrl: string; close: () => Promise<void> };

/** `extra` registers test-only routes before the server starts listening. */
export async function startServer(extra?: (app: FastifyInstance) => void | Promise<void>): Promise<TestServer> {
  const app = await buildApp();
  if (extra) await extra(app);
  await app.listen({ port: 0, host: '127.0.0.1' });
  const { port } = app.server.address() as AddressInfo;
  return { app, baseUrl: `http://127.0.0.1:${port}`, close: () => app.close() };
}

export type Res = { status: number; headers: http.IncomingHttpHeaders; text: string; body: any };

export type ReqOpts = {
  headers?: Record<string, string>;
  token?: string;
  /** Object → JSON; string / Buffer → sent as is. */
  body?: unknown;
  contentType?: string;
  /** Send these chunks with Transfer-Encoding: chunked (no Content-Length). */
  chunks?: Buffer[];
};

export function request(baseUrl: string, method: string, path: string, opts: ReqOpts = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { ...(opts.headers ?? {}) };
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    let payload: Buffer | undefined;
    if (opts.chunks) {
      headers['transfer-encoding'] = 'chunked';
      headers['content-type'] ??= opts.contentType ?? 'application/json';
    } else if (opts.body !== undefined) {
      payload = Buffer.isBuffer(opts.body)
        ? opts.body
        : Buffer.from(typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body));
      headers['content-type'] ??= opts.contentType ?? 'application/json';
      headers['content-length'] = String(payload.length);
    }
    const url = new URL(path, baseUrl);
    const req = http.request(
      { method, hostname: url.hostname, port: url.port, path: path, headers, agent: false, maxHeaderSize: 200000 },
      (res) => {
        const parts: Buffer[] = [];
        res.on('data', (d: Buffer) => parts.push(d));
        res.on('end', () => {
          const text = Buffer.concat(parts).toString('utf8');
          let body: any = undefined;
          try { body = text ? JSON.parse(text) : undefined; } catch { body = undefined; }
          resolve({ status: res.statusCode ?? 0, headers: res.headers, text, body });
        });
        res.on('error', reject);
      },
    );
    req.on('error', reject);
    if (opts.chunks) {
      for (const c of opts.chunks) req.write(c);
      req.end();
    } else {
      req.end(payload);
    }
  });
}

export const uniqueEmail = (tag = 'u') => `${tag}-${randomBytes(6).toString('hex')}@example.test`;

/** Register a fresh random user through the API (route lands in J2). */
export async function register(baseUrl: string, over: { email?: string; password?: string; name?: string } = {}) {
  const email = over.email ?? uniqueEmail();
  const password = over.password ?? 'correct-horse-battery';
  const res = await request(baseUrl, 'POST', '/api/auth/register', { body: { email, password, name: over.name ?? 'Test User' } });
  return { email, password, res, token: res.body?.token as string | undefined, user: res.body?.user };
}

export async function login(baseUrl: string, email: string, password: string) {
  const res = await request(baseUrl, 'POST', '/api/auth/login', { body: { email, password } });
  return { res, token: res.body?.token as string | undefined };
}
