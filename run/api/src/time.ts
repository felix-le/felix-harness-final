// Wall-clock <-> UTC conversion with IANA zones, using only Intl (no new package).
// DST rules (spec R54-R55): a local time inside a spring-forward gap does not exist -> InvalidLocalTime;
// a local time inside a fall-back fold is ambiguous -> the earlier occurrence (the one before the clocks go back).

export class InvalidLocalTime extends Error {}

const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;
const TZ_RE = /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+){0,2}$/;

export type Local = { y: number; mo: number; d: number; h: number; mi: number; s: number };

/** Parse `YYYY-MM-DDTHH:mm[:ss]` (no offset). Returns null for anything else, including impossible dates. */
export function parseLocal(v: unknown): Local | null {
  if (typeof v !== 'string') return null;
  const m = LOCAL_RE.exec(v);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = [m[1], m[2], m[3], m[4], m[5], m[6] ?? '0'].map(Number);
  if (y < 1 || mo < 1 || mo > 12 || d < 1 || h > 23 || mi > 59 || s > 59) return null;
  if (d > new Date(Date.UTC(2000 + (y % 400), mo, 0)).getUTCDate()) return null; // same leap pattern as y
  return { y, mo, d, h, mi, s };
}

/** "Local as UTC" milliseconds (the wall clock read as if it were UTC). */
function asUtcMs(l: Local): number {
  const dt = new Date(0);
  dt.setUTCFullYear(l.y, l.mo - 1, l.d);
  dt.setUTCHours(l.h, l.mi, l.s, 0);
  return dt.getTime();
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric', era: 'short',
    });
    fmtCache.set(tz, f);
  }
  return f;
}

/** True when `tz` is an IANA zone name known to the runtime (offsets like "+05:00" are not names). */
export function isValidTimezone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || tz.length > 64 || !TZ_RE.test(tz)) return false;
  try {
    fmt(tz);
    return true;
  } catch {
    return false;
  }
}

/** Offset of `tz` at instant `t` in ms (local wall clock minus UTC). */
function offsetAt(tz: string, t: number): number {
  const p: Record<string, string> = {};
  for (const part of fmt(tz).formatToParts(new Date(t))) p[part.type] = part.value;
  let y = Number(p.year);
  if (p.era === 'BC' || p.era === 'B') y = 1 - y;
  const local = asUtcMs({ y, mo: Number(p.month), d: Number(p.day), h: Number(p.hour), mi: Number(p.minute), s: Number(p.second) });
  return local - Math.floor(t / 1000) * 1000;
}

/** Convert a wall-clock time in `tz` to a UTC instant (ms). Throws InvalidLocalTime in a DST gap. */
export function localToUtc(tz: string, l: Local): number {
  const wall = asUtcMs(l);
  const DAY = 86_400_000;
  const offsets = new Set([offsetAt(tz, wall - DAY), offsetAt(tz, wall + DAY)]);
  const valid: number[] = [];
  for (const o of offsets) {
    const utc = wall - o;
    if (offsetAt(tz, utc) === o) valid.push(utc);
  }
  if (valid.length === 0) throw new InvalidLocalTime('Local time does not exist in this timezone');
  return Math.min(...valid); // fold: earlier occurrence
}

/** Wall-clock string as returned by the API: `YYYY-MM-DDTHH:mm`, `:ss` only when seconds != 0. */
export function formatLocal(l: Local): string {
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(l.y, 4)}-${p(l.mo)}-${p(l.d)}T${p(l.h)}:${p(l.mi)}${l.s ? ':' + p(l.s) : ''}`;
}

export function toLocalString(v: string): string {
  const l = parseLocal(v.replace(' ', 'T').slice(0, 19));
  return formatLocal(l!);
}

const ISO_OFFSET_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;

/** Parse a UTC ISO timestamp with `Z` or an offset to epoch ms; null when malformed or impossible. */
export function parseInstant(v: unknown): number | null {
  if (typeof v !== 'string' || v.length > 40) return null;
  const m = ISO_OFFSET_RE.exec(v);
  if (!m) return null;
  const base = parseLocal(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}${m[6] ? ':' + m[6] : ''}`);
  if (!base) return null;
  let off = 0;
  if (m[7] !== 'Z') {
    const [oh, om] = [Number(m[7].slice(1, 3)), Number(m[7].slice(4, 6))];
    if (oh > 23 || om > 59) return null;
    off = (m[7][0] === '-' ? -1 : 1) * (oh * 60 + om) * 60_000;
  }
  const frac = /\.(\d{1,9})/.exec(v);
  const ms = frac ? Math.floor(Number(('0.' + frac[1]).slice(0, 5)) * 1000) : 0;
  const t = asUtcMs(base) - off + ms;
  return Number.isSafeInteger(t) && t >= -62135596800000 && t <= 253402300799999 ? t : null;
}
