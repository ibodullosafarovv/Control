import { domainToASCII } from 'node:url';
import { MAX_MODE_APPS, MAX_MODE_SITES, isAppLocation, isAppName, isFolderName } from '../../src/desktop/services/limits';

/** Validators consume structured-clone values, never renderer type annotations. */
export type Guard<T> = (value: unknown) => value is T;
export const stringOf = (max: number, pattern?: RegExp): Guard<string> =>
  (v): v is string => typeof v === 'string' && v.length <= max && !v.includes('\0') && (!pattern || pattern.test(v));
export const str = stringOf(1_048_576);
export const line = stringOf(4096, /^[^\x00-\x1f\x7f]*$/);
export const bool: Guard<boolean> = (v): v is boolean => typeof v === 'boolean';
export const num: Guard<number> = (v): v is number => typeof v === 'number' && Number.isFinite(v);
export const integer = (min: number, max: number): Guard<number> =>
  (v): v is number => num(v) && Number.isSafeInteger(v) && v >= min && v <= max;
export const empty: Guard<undefined> = (v): v is undefined => v === undefined;
type Fields = Record<string, Guard<unknown>>;
const shapeFields = new WeakMap<object, Fields>();
/** The field checks of a `shape`, also through `optional` and `nullable`, so one bad field can be repaired alone. */
export const fieldsOf = (g: Guard<never> | Guard<unknown>): Fields | undefined => shapeFields.get(g);
function sameFields<T extends object>(from: object, to: T): T {
  const fields = shapeFields.get(from);
  if (fields) shapeFields.set(to, fields);
  return to;
}
export const optional = <T>(g: Guard<T>): Guard<T | undefined> =>
  sameFields(g, (v: unknown): v is T | undefined => v === undefined || g(v));
export const nullable = <T>(g: Guard<T>): Guard<T | null> =>
  sameFields(g, (v: unknown): v is T | null => v === null || g(v));
export const literal = <const T extends string | number>(...values: T[]): Guard<T> =>
  (v): v is T => values.some(x => x === v);

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && [null, Object.prototype].includes(Object.getPrototypeOf(v));
}
export const safeKey = (k: string) => k.length <= 1024 && !(k in Object.prototype) && k !== 'prototype';
export function list<T>(g: Guard<T>, max = 100_000): Guard<T[]> {
  return (v): v is T[] => Array.isArray(v) && v.length <= max && Object.keys(v).length === v.length &&
    Array.from(v).every(g);
}
export function dictionary<T>(g: Guard<T>, key = safeKey, max = 50_000): Guard<Record<string, T>> {
  return (v): v is Record<string, T> => isRecord(v) && Object.keys(v).length <= max &&
    Object.entries(v).every(([k, val]) => safeKey(k) && key(k) && g(val));
}
type OptionalFields<T> = { [K in keyof T as undefined extends T[K] ? never : K]: T[K] } &
  { [K in keyof T as undefined extends T[K] ? K : never]?: T[K] };
export function shape<T extends object>(fields: { [K in keyof T]-?: Guard<T[K]> }, allowExtra = false): Guard<OptionalFields<T>> {
  const entries: [string, Guard<unknown>][] = Object.entries(fields);
  const guard = (v: unknown): v is OptionalFields<T> => isRecord(v) && (allowExtra || Object.keys(v).every(k => Object.hasOwn(fields, k))) &&
    entries.every(([k, g]) => g(v[k]));
  shapeFields.set(guard, Object.fromEntries(entries));
  return guard;
}
// Stop cycles, repeated-reference amplification, non-JSON objects and huge snapshots before walking a schema.
export function bounded(value: unknown): boolean {
  let nodes = 0;
  let chars = 0;
  const seen = new Set<object>();
  function visit(v: unknown, depth: number): boolean {
    if (++nodes > 2_000_000 || depth > 32) return false;
    if (typeof v === 'string') return (chars += v.length) <= 32 * 1024 * 1024;
    if (v === null || v === undefined || bool(v) || num(v)) return true;
    if ((!isRecord(v) && !Array.isArray(v)) || seen.has(v)) return false;
    seen.add(v);
    const valid = Object.entries(v).every(([k, child]) => safeKey(k) && visit(child, depth + 1));
    seen.delete(v);
    return valid;
  }
  return visit(value, 0);
}
export const date: Guard<string> = (v): v is string => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) &&
  Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
export const time = stringOf(5, /^(?:[01]\d|2[0-3]):[0-5]\d$/);
export const endTime: Guard<string> = (v): v is string => v === '24:00' || time(v);
export const id: Guard<string> = (v): v is string => line(v) && !!v.trim() && v.length <= 512 && safeKey(v);
export const calendarId: Guard<string> = (v): v is string => id(v) && !/[\/\\?#]/.test(v) && v !== '.' && v !== '..';
export const leaf: Guard<string> = isFolderName;
// The blocker historically accepts pasted http(s) URLs and internationalized domains.
export function isDomainEntry(value: unknown): value is string {
  if (!line(value) || !value.trim() || /[\s\\]/.test(value)) return false;
  const raw = value.replace(/^https?:\/\//i, '');
  const authority = raw.split(/[/?#]/, 1)[0];
  if (authority.includes('@') || authority.includes('%') || (!/^https?:\/\//i.test(value) && raw !== authority)) return false;
  if (authority.includes(':') && !/:\d{1,5}$/.test(authority)) return false;
  const [host, port] = authority.split(':');
  if (port !== undefined && Number(port) > 65535) return false;
  // A second colon is invalid even if the final suffix resembles a port.
  if (authority.split(':').length > 2) return false;
  const ascii = domainToASCII(host.replace(/\.$/, ''));
  return ascii.length <= 253 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(ascii);
}
export const domains = list(isDomainEntry, MAX_MODE_SITES);
export const apps = list(isAppName, MAX_MODE_APPS);
/** Allowed apps may also be stored as the location of a macOS app bundle. */
export const allowedApps = list((v: unknown): v is string => isAppName(v) || isAppLocation(v), MAX_MODE_APPS);
