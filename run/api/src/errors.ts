// One error shape for every non-2xx (docs/CONTRACT.md §0): {"error":{"code","message"}}.
export class AppError extends Error {
  constructor(public statusCode: number, public code: string, message: string) {
    super(message);
  }
}
export const notFound = (m = 'Not found') => new AppError(404, 'not_found', m);
export const validation = (m = 'Invalid request') => new AppError(400, 'validation_error', m);
export const unauthorized = (m = 'Unauthorized') => new AppError(401, 'unauthenticated', m);
export const forbidden = (m = 'Forbidden') => new AppError(403, 'forbidden', m);
export const conflict = (m = 'Conflict', code = 'conflict') => new AppError(409, code, m);
export const payloadTooLarge = (m = 'Body too large') => new AppError(413, 'payload_too_large', m);
export const unavailable = (m = 'Service unavailable') => new AppError(503, 'service_unavailable', m);

export type Mapped = { status: number; code: string; message: string };

type ConstraintLookup = (name: string) => { status: number; code: string } | undefined;
let lookup: ConstraintLookup = () => undefined;
/** constraints.ts installs its registry here (avoids an import cycle). */
export function setConstraintLookup(fn: ConstraintLookup) {
  lookup = fn;
}

const UNAVAILABLE: Mapped = { status: 503, code: 'service_unavailable', message: 'Service unavailable' };

/** Map any thrown value to { status, code, message }. Never leaks the original message. */
export function mapError(err: any): Mapped {
  if (err instanceof AppError) return { status: err.statusCode, code: err.code, message: err.message };
  const c = err?.code as string | undefined;
  const msg = String(err?.message ?? '');
  if (c === '23505' || c === '23514' || c === '23502' || c === '23P01') {
    const reg = typeof err?.constraint === 'string' ? lookup(err.constraint) : undefined;
    if (reg) return { status: reg.status, code: reg.code, message: reg.status >= 500 ? 'Internal error' : 'Conflict' };
    if (c === '23505') return { status: 409, code: 'conflict', message: 'Conflict' };
    return { status: 500, code: 'internal', message: 'Internal error' };
  }
  if (c === '23503') return { status: 404, code: 'not_found', message: 'Not found' };
  if (c === '22021' || c === '22P02') return { status: 400, code: 'validation_error', message: 'Invalid request' };
  if (c === '40P01' || c === '40001' || c === '55P03' || c === '57014' || c === 'POOL_TIMEOUT') return UNAVAILABLE;
  if (/timeout exceeded when trying to connect/i.test(msg)) return UNAVAILABLE;
  if (
    c === '57P01' || c === '57P02' || c === '57P03' || c === 'ECONNREFUSED' || c === 'ENOTFOUND' ||
    c === 'ECONNRESET' || c === 'ETIMEDOUT' || c === 'EAI_AGAIN' || c === 'EHOSTUNREACH'
  )
    return UNAVAILABLE;
  if (Array.isArray(err?.errors) && err.errors.some((x: any) => /^(ECONN|ENOTFOUND|ETIMEDOUT|EHOST)/.test(String(x?.code))))
    return UNAVAILABLE;
  if (/connection terminated|connection ended unexpectedly/i.test(msg)) return UNAVAILABLE;
  if (typeof c === 'string' && c.startsWith('08')) return UNAVAILABLE;
  if (c === 'FST_ERR_CTP_BODY_TOO_LARGE') return { status: 413, code: 'payload_too_large', message: 'Body too large' };
  if (
    err?.validation || c === 'FST_ERR_CTP_INVALID_CONTENT_LENGTH' || c === 'FST_ERR_CTP_EMPTY_JSON_BODY' ||
    c === 'FST_ERR_CTP_INVALID_JSON_BODY' || c === 'FST_ERR_VALIDATION' || c === 'FST_ERR_CTP_INVALID_MEDIA_TYPE' ||
    err?.statusCode === 400 || err?.statusCode === 415
  )
    return { status: 400, code: 'validation_error', message: 'Invalid request' };
  if (err?.statusCode === 404) return { status: 404, code: 'not_found', message: 'Not found' };
  return { status: 500, code: 'internal', message: 'Internal error' };
}
