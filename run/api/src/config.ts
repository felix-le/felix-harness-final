// One place for every number. Body limit and timeouts come from docs/CAPACITY.md §3.
const int = (v: string | undefined, d: number) => {
  const n = Number(v);
  return v !== undefined && v !== '' && Number.isInteger(n) && n >= 0 ? n : d;
};

export const config = {
  port: int(process.env.PORT, 8080),
  databaseUrl: process.env.DATABASE_URL || 'postgres://postgres:dev@localhost:5432/app',
  /** Empty: generated once and stored in app_secrets (migration 000). */
  cursorSecretEnv: process.env.CURSOR_SECRET || '',
  orderHoldSeconds: int(process.env.ORDER_HOLD_SECONDS, 600),
  webhookRetryBaseSeconds: int(process.env.WEBHOOK_RETRY_BASE_SECONDS, 2),
  webhookAllowedHosts: (process.env.WEBHOOK_ALLOWED_HOSTS || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean),
  bodyLimit: 131072, // 128 KiB JSON (CAPACITY §3); upload routes set their own route bodyLimit
  maxParamLength: 65536,
  maxHeaderSize: 70000,
  drainLimit: 64 * 1024 * 1024,
  requestTimeout: 30000,
  headersTimeout: 15000,
  connectionsCheckingInterval: 1000,
  drainStallMs: 5000,
  poolMax: 20,
  poolWaitMs: 5000,
  lockTimeoutMs: 4000,
  statementTimeoutMs: 5000,
  deadlockRetries: 3,
  logRedact: [
    'req.headers.authorization',
    'req.headers["idempotency-key"]',
    'req.body',
    '*.password',
    '*.card_number',
    '*.secret',
    '*.token',
  ],
};
