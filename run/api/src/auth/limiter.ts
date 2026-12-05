// Login limiter (spec :145, CAPACITY §2e). In-process map keyed by the lowercased email.
//  (a) before hashing: failures in the last 60 s >= 10 -> 429 (adds no timestamp)
//  (b) after a failed verify: push a timestamp atomically; newCount > 10 -> 429 else 401.
// Correct logins never touch the counter. Synchronous JS = atomic between awaits.
import { onStop } from '../hooks.js';

const WINDOW_MS = 60_000;
const MAX_FAILS = 10;
const MAX_KEYS = 100_000;

let clock: () => number = Date.now;
export const setLimiterClock = (fn: (() => number) | null): void => void (clock = fn ?? Date.now);

const hits = new Map<string, number[]>();
let timer: NodeJS.Timeout | null = null;

function prune(arr: number[], now: number): void {
  let i = 0;
  while (i < arr.length && arr[i] <= now - WINDOW_MS) i++;
  if (i) arr.splice(0, i);
}

function sweep(): void {
  const now = clock();
  for (const [k, arr] of hits) {
    prune(arr, now);
    if (arr.length === 0) hits.delete(k);
  }
}

function ensureTimer(): void {
  if (timer) return;
  timer = setInterval(sweep, WINDOW_MS);
  timer.unref();
  onStop(() => {
    if (timer) clearInterval(timer);
    timer = null;
  });
}

export const resetLimiter = (): void => hits.clear();

/** (a) True when this email is already blocked. */
export function isBlocked(key: string): boolean {
  const arr = hits.get(key);
  if (!arr) return false;
  prune(arr, clock());
  if (arr.length === 0) {
    hits.delete(key);
    return false;
  }
  return arr.length >= MAX_FAILS;
}

/** (b) Record a real failure; returns true when this failure is already over the limit (-> 429). */
export function recordFailure(key: string): boolean {
  ensureTimer();
  const now = clock();
  let arr = hits.get(key);
  if (!arr) {
    if (hits.size >= MAX_KEYS) {
      sweep();
      if (hits.size >= MAX_KEYS) hits.delete(hits.keys().next().value as string);
    }
    arr = [];
    hits.set(key, arr);
  }
  prune(arr, now);
  arr.push(now);
  return arr.length > MAX_FAILS;
}
