// CSV writer: RFC 4180 quoting plus formula-injection neutralisation (R124).
/**
 * A cell whose first non-whitespace char is = + - @ (or that starts with TAB / CR) gets a leading `'`.
 * `\s` covers NBSP, ideographic and Unicode spaces, so " =1+1" and NBSP"=1" are caught.
 */
export function neutralise(v: string): string {
  return /^[\t\r]/.test(v) || /^\s*[=+\-@]/.test(v) ? `'${v}` : v;
}

export function cell(v: string | null | undefined): string {
  const s = neutralise(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const csvRow = (cells: Array<string | null | undefined>): string => cells.map(cell).join(',') + '\r\n';
