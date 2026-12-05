import type { IncomingMessage } from 'node:http';
import Fastify, { type FastifyInstance } from 'fastify';
import swagger from '@fastify/swagger';
import { config } from './config.js';
import { mapError } from './errors.js';
import { loadConstraints } from './constraints.js';
import { getAuthHook, runStopHooks } from './hooks.js';
import { BAD_BODY } from './validate.js';
import { loadRoutes } from './routes/_loader.js';

const tooLarge = { error: { code: 'payload_too_large', message: 'Body too large' } };

// Chunked oversize bodies have no Content-Length, so the onRequest hook cannot see them. Fastify rejects
// at bodyLimit; drain the rest (bounded) before replying 413 so the client reads it instead of a reset.
const drainRest = (raw: IncomingMessage) =>
  new Promise<void>((resolve) => {
    if (raw.complete || raw.destroyed) return resolve();
    let seen = 0;
    let timer: NodeJS.Timeout;
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(done, config.drainStallMs);
    };
    raw.on('data', (d: Buffer) => {
      seen += d.length;
      if (seen > config.drainLimit) done();
      else arm();
    });
    raw.on('end', done);
    raw.on('error', done);
    raw.on('close', done);
    arm();
    raw.resume();
  });

export async function buildApp(): Promise<FastifyInstance> {
  await loadConstraints();

  const app = Fastify({
    logger:
      process.env.NODE_ENV === 'test' || process.env.VITEST
        ? false
        : { redact: { paths: config.logRedact, censor: '[redacted]' } },
    bodyLimit: config.bodyLimit,
    requestTimeout: config.requestTimeout,
    connectionTimeout: config.requestTimeout,
    http: {
      maxHeaderSize: config.maxHeaderSize,
      headersTimeout: config.headersTimeout,
      connectionsCheckingInterval: config.connectionsCheckingInterval,
    },
    maxParamLength: config.maxParamLength,
    // Routing-level failures (bad percent-encoding, over-long param): ids are opaque, so these are 404.
    frameworkErrors: (_err, _req, reply: any) => {
      reply.status(404).send({ error: { code: 'not_found', message: 'Not found' } });
    },
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false, allErrors: false } },
  });

  // Validation happens in handlers (after 404/403); schemas are for OpenAPI only.
  app.setValidatorCompiler(() => () => true);

  // Parsers never throw: a bad body reaches the handler as a sentinel and becomes a 400 after 404/403.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    try {
      done(null, body === '' ? BAD_BODY : JSON.parse(body as string));
    } catch {
      done(null, BAD_BODY);
    }
  });
  app.addContentTypeParser('*', { parseAs: 'buffer' }, (_req, _body, done) => done(null, BAD_BODY));

  // swagger first, so the OpenAPI document lists every route including /health.
  await app.register(swagger, { openapi: { info: { title: 'Gatehouse API', version: '1.0.0' } } });

  // 401 before 413: the auth hook is registered before the oversize hook. J2 installs it via setAuthHook.
  app.addHook('onRequest', async (req, reply) => {
    const hook = getAuthHook();
    if (hook && req.routeOptions?.config?.auth) await hook(req, reply);
  });

  // Oversize declared body: consume it (bounded) before answering, so the client finishes sending and
  // reliably reads the 413 instead of a reset socket. Routes may set their own bodyLimit (uploads).
  app.addHook('onRequest', async (req, reply) => {
    const limit = req.routeOptions?.bodyLimit ?? config.bodyLimit;
    const len = Number(req.headers['content-length']);
    if (!Number.isFinite(len) || len <= limit) return;
    let stalled = false;
    if (len <= config.drainLimit) {
      await new Promise<void>((resolve) => {
        let timer: NodeJS.Timeout;
        const arm = () => {
          clearTimeout(timer);
          timer = setTimeout(() => {
            stalled = true;
            resolve();
          }, config.drainStallMs);
        };
        const done = () => {
          clearTimeout(timer);
          resolve();
        };
        req.raw.on('data', arm);
        req.raw.on('end', done);
        req.raw.on('error', done);
        req.raw.on('close', done);
        arm();
        req.raw.resume();
      });
    }
    reply.header('connection', 'close');
    if (stalled) reply.raw.once('finish', () => req.raw.destroy());
    return reply.status(413).send(tooLarge);
  });

  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('x-content-type-options', 'nosniff');
    if (String(reply.getHeader('content-type') ?? '').includes('application/json')) reply.header('cache-control', 'no-store');
    return payload;
  });

  app.addHook('onClose', async () => {
    await runStopHooks();
  });

  app.setErrorHandler(async (err, req, reply) => {
    const m = mapError(err);
    if (m.status === 413 && !req.raw.complete) {
      reply.header('connection', 'close');
      await drainRest(req.raw);
    }
    if (m.status === 500) req.log.error({ err }, 'unhandled error');
    reply.status(m.status).send({ error: { code: m.code, message: m.message } });
  });
  app.setNotFoundHandler((_req, reply) => {
    reply.status(404).send({ error: { code: 'not_found', message: 'Not found' } });
  });

  await loadRoutes(app);
  return app;
}
