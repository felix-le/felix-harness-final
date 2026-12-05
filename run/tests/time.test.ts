import { describe, it, expect } from 'vitest';
import { localToUtc, parseLocal, formatLocal, isValidTimezone, parseInstant, InvalidLocalTime } from '../api/src/time.js';

const utc = (tz: string, s: string) => new Date(localToUtc(tz, parseLocal(s)!)).toISOString();

describe('time: DST (R54, R55)', () => {
  it('normal time', () => {
    expect(utc('America/Toronto', '2027-06-10T10:00')).toBe('2027-06-10T14:00:00.000Z');
    expect(utc('America/Toronto', '2027-01-10T10:00')).toBe('2027-01-10T15:00:00.000Z');
    expect(utc('UTC', '2027-01-10T10:00:30')).toBe('2027-01-10T10:00:30.000Z');
  });
  it('spring-forward gap throws', () => {
    expect(() => localToUtc('America/Toronto', parseLocal('2027-03-14T02:30')!)).toThrow(InvalidLocalTime);
    expect(() => localToUtc('America/Toronto', parseLocal('2027-03-14T02:00')!)).toThrow(InvalidLocalTime);
    expect(() => localToUtc('Europe/London', parseLocal('2027-03-28T01:30')!)).toThrow(InvalidLocalTime);
  });
  it('edges around the gap are valid', () => {
    expect(utc('America/Toronto', '2027-03-14T01:59:59')).toBe('2027-03-14T06:59:59.000Z');
    expect(utc('America/Toronto', '2027-03-14T03:00')).toBe('2027-03-14T07:00:00.000Z');
  });
  it('fall-back fold resolves to the earlier occurrence', () => {
    expect(utc('America/Toronto', '2027-11-07T01:30')).toBe('2027-11-07T05:30:00.000Z');
    expect(utc('America/Toronto', '2027-11-07T01:00')).toBe('2027-11-07T05:00:00.000Z');
    expect(utc('America/Toronto', '2027-11-07T02:00')).toBe('2027-11-07T07:00:00.000Z');
    expect(utc('Europe/London', '2027-10-31T01:30')).toBe('2027-10-31T00:30:00.000Z');
  });
  it('half-hour zones and southern hemisphere', () => {
    expect(utc('Asia/Kolkata', '2027-06-10T10:00')).toBe('2027-06-10T04:30:00.000Z');
    expect(() => localToUtc('Australia/Sydney', parseLocal('2027-10-03T02:30')!)).toThrow(InvalidLocalTime);
  });
});

describe('time: parsing', () => {
  it('local strings', () => {
    expect(parseLocal('2027-02-29T10:00')).toBeNull();
    expect(parseLocal('2028-02-29T10:00')).not.toBeNull();
    expect(parseLocal('2027-06-10T24:00')).toBeNull();
    expect(parseLocal('2027-06-10T10:00Z')).toBeNull();
    expect(parseLocal('2027-06-10T10:00+01:00')).toBeNull();
    expect(parseLocal('2027-06-10 10:00')).toBeNull();
    expect(parseLocal(5)).toBeNull();
  });
  it('format drops :ss when zero', () => {
    expect(formatLocal(parseLocal('2027-06-10T10:00:00')!)).toBe('2027-06-10T10:00');
    expect(formatLocal(parseLocal('2027-06-10T10:00:05')!)).toBe('2027-06-10T10:00:05');
  });
  it('timezone names', () => {
    expect(isValidTimezone('America/Toronto')).toBe(true);
    expect(isValidTimezone('UTC')).toBe(true);
    for (const bad of ['Mars/Olympus', '+05:00', '', 'EST5EDTX', 5, 'a'.repeat(100)]) expect(isValidTimezone(bad)).toBe(false);
  });
  it('instants need Z or offset', () => {
    expect(parseInstant('2027-06-10T10:00:00Z')).toBe(Date.UTC(2027, 5, 10, 10));
    expect(parseInstant('2027-06-10T10:00:00+02:00')).toBe(Date.UTC(2027, 5, 10, 8));
    expect(parseInstant('2027-06-10T10:00:00.250Z')).toBe(Date.UTC(2027, 5, 10, 10) + 250);
    expect(parseInstant('2027-06-10T10:00:00')).toBeNull();
    expect(parseInstant('2027-02-30T10:00:00Z')).toBeNull();
    expect(parseInstant('nope')).toBeNull();
  });
});
