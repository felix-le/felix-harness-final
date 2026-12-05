// Hand-written multipart/form-data reader (N1: no new package). Every malformed input is a 400
// validation_error; nothing here throws anything else. The body is already buffered (route bodyLimit).
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { validation } from './errors.js';

export type FilePart = { filename: string | null; data: Buffer };

const CRLF = Buffer.from('\r\n');
const HEAD_END = Buffer.from('\r\n\r\n');
const MAX_HEAD = 8192;
const MAX_PARTS = 20;

/** Buffer multipart bodies in this plugin scope; other content types fall through to the BAD_BODY parser. */
export function registerMultipart(app: FastifyInstance): void {
  app.addContentTypeParser('multipart/form-data', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));
}

function boundaryOf(contentType: string | undefined): string {
  const m = /^\s*multipart\/form-data\s*;(.*)$/is.exec(contentType ?? '');
  if (!m) throw validation('Expected multipart/form-data');
  const p = /(?:^|;)\s*boundary\s*=\s*(?:"([^"]*)"|([^\s;"]+))/i.exec(m[1]);
  const b = p ? (p[1] ?? p[2]) : '';
  if (!b || b.length > 70 || /[\r\n]/.test(b)) throw validation('Bad multipart boundary');
  return b;
}

function nameOf(head: string): { name: string | null; filename: string | null } {
  const line = head.split(/\r\n/).find((l) => /^content-disposition\s*:/i.test(l));
  if (!line) return { name: null, filename: null };
  const get = (k: string) => {
    const m = new RegExp(`;\\s*${k}\\s*=\\s*(?:"((?:[^"\\\\]|\\\\.)*)"|([^\\s;"]+))`, 'i').exec(line);
    return m ? (m[1] ?? m[2]) : null;
  };
  return { name: get('name'), filename: get('filename') };
}

/** Every part as {name, filename, data}. Throws 400 on any framing error. */
export function parseParts(body: unknown, contentType: string | undefined): Array<{ name: string | null } & FilePart> {
  const boundary = boundaryOf(contentType);
  if (!Buffer.isBuffer(body) || body.length === 0) throw validation('Empty body');
  const delim = Buffer.from(`--${boundary}`);
  const inner = Buffer.concat([CRLF, delim]);
  // A delimiter line is the delimiter followed by optional blanks and CRLF, or "--" for the last one.
  const afterDelim = (pos: number): { last: boolean; next: number } | null => {
    if (body[pos] === 0x2d && body[pos + 1] === 0x2d) return { last: true, next: pos + 2 };
    let i = pos;
    while (body[i] === 0x20 || body[i] === 0x09) i++;
    if (body[i] === 0x0d && body[i + 1] === 0x0a) return { last: false, next: i + 2 };
    return null;
  };
  if (body.indexOf(delim) !== 0) throw validation('Malformed multipart body');
  let st = afterDelim(delim.length);
  if (!st) throw validation('Malformed multipart body');
  const parts: Array<{ name: string | null } & FilePart> = [];
  while (!st.last) {
    if (parts.length >= MAX_PARTS) throw validation('Too many parts');
    const start = st.next;
    // search from the CRLF that ended the delimiter line, so a part with no headers still matches
    const hEnd = body.indexOf(HEAD_END, start - 2);
    const headEnd = hEnd < 0 ? -1 : hEnd + 2;
    if (headEnd < 0 || headEnd - start > MAX_HEAD) throw validation('Malformed part headers');
    const head = body.toString('latin1', start, headEnd);
    const dataStart = headEnd + 2;
    // find the next real delimiter line
    let from = dataStart - 2; // allow empty data: CRLF directly before the delimiter
    let cut = -1;
    let nxt: { last: boolean; next: number } | null = null;
    for (;;) {
      const at = body.indexOf(inner, from);
      if (at < 0) break;
      const a = afterDelim(at + inner.length);
      if (a && at + 2 >= dataStart) {
        cut = at;
        nxt = a;
        break;
      }
      from = at + 1;
    }
    if (cut < 0 || !nxt) throw validation('Missing closing boundary');
    const { name, filename } = nameOf(head);
    parts.push({ name, filename, data: body.subarray(dataStart, cut) });
    st = nxt;
  }
  return parts;
}

/** The single `file` part of a request. 400 when not multipart, no file part, or more than one. */
export function singleFile(req: FastifyRequest): FilePart {
  const parts = parseParts(req.body, req.headers['content-type']);
  const files = parts.filter((p) => p.name === 'file');
  if (files.length !== 1) throw validation('Exactly one file part is required');
  return files[0];
}
