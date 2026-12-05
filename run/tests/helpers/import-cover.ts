// Multipart builders and fixtures for the import / cover tests (J10).
import { request, type Res } from './http.js';

export const BOUNDARY = 'xX-test-boundary-7MA4YWxk';
export const MP = `multipart/form-data; boundary=${BOUNDARY}`;

export type Part = { name: string; filename?: string; type?: string; data: Buffer | string };

export function multipart(parts: Part[], boundary = BOUNDARY): Buffer {
  const out: Buffer[] = [];
  for (const p of parts) {
    let h = `--${boundary}\r\nContent-Disposition: form-data; name="${p.name}"`;
    if (p.filename !== undefined) h += `; filename="${p.filename}"`;
    h += '\r\n';
    if (p.type) h += `Content-Type: ${p.type}\r\n`;
    out.push(Buffer.from(h + '\r\n'), Buffer.isBuffer(p.data) ? p.data : Buffer.from(p.data), Buffer.from('\r\n'));
  }
  out.push(Buffer.from(`--${boundary}--\r\n`));
  return Buffer.concat(out);
}

export const fileBody = (data: Buffer | string, filename = 'f.bin', type = 'application/octet-stream') =>
  multipart([{ name: 'file', filename, type, data }]);

export const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const JPEG_SIG = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
/** A PNG-signed file of exactly `size` bytes. */
export const pngOf = (size: number) => Buffer.concat([PNG_SIG, Buffer.alloc(size - PNG_SIG.length, 0x41)]);
export const jpegOf = (size: number) => Buffer.concat([JPEG_SIG, Buffer.alloc(size - JPEG_SIG.length, 0x42)]);

export const putCover = (baseUrl: string, token: string | undefined, orgId: string, eventId: string, body: Buffer | string, contentType = MP): Promise<Res> =>
  request(baseUrl, 'PUT', `/api/orgs/${orgId}/events/${eventId}/cover`, { token, body, contentType });

export const postImport = (baseUrl: string, token: string | undefined, orgId: string, eventId: string, body: Buffer | string, contentType = MP): Promise<Res> =>
  request(baseUrl, 'POST', `/api/orgs/${orgId}/events/${eventId}/attendees/import`, { token, body, contentType });

export const csvFile = (csv: string | Buffer) => fileBody(csv, 'a.csv', 'text/csv');
