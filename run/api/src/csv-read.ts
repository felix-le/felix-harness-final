// RFC 4180 reader for the attendee import. Pure; the caller bounds the input size first.
import { validation } from './errors.js';

/** Rows of cells. Blank lines are dropped. A quote opens a quoted cell only at the start of a cell. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let i = 0;
  const n = text.length;
  let blank = true; // current line has no content yet
  const endRow = () => {
    row.push(cell);
    if (!(row.length === 1 && row[0] === '' && blank)) rows.push(row);
    row = [];
    cell = '';
    blank = true;
  };
  while (i < n) {
    const ch = text[i];
    if (ch === '"' && cell === '' && (blank || text[i - 1] === ',')) {
      i++;
      blank = false;
      for (;;) {
        if (i >= n) throw validation('Unterminated quoted cell');
        if (text[i] === '"') {
          if (text[i + 1] === '"') {
            cell += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        cell += text[i++];
      }
      if (i < n && text[i] !== ',' && text[i] !== '\n' && text[i] !== '\r') throw validation('Malformed CSV');
      continue;
    }
    if (ch === ',') {
      row.push(cell);
      cell = '';
      blank = false;
      i++;
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      i++;
      endRow();
    } else {
      cell += ch;
      blank = false;
      i++;
    }
  }
  if (!blank || cell !== '' || row.length) endRow();
  return rows;
}

/** Decode strict UTF-8 (BOM stripped). Throws 400 on invalid bytes (UTF-16 fails here). */
export function decodeUtf8(buf: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    throw validation('File is not valid UTF-8');
  }
}
