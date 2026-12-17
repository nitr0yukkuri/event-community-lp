export const KEY = 'members:v1';
export const STALE_MS = 2 * 60 * 60 * 1000;
export function validCount(n) {
  return Number.isSafeInteger(n) && n >= 0 && n <= 100000000;
}
export function snapshot(count, now = Date.now()) {
  if (!validCount(count) || !Number.isFinite(now)) throw Error('invalid snapshot');
  return { count, updatedAt: new Date(now).toISOString() };
}
export function readSnapshot(value, now = Date.now()) {
  if (!value || !validCount(value.count) || typeof value.updatedAt !== 'string') return null;
  const at = Date.parse(value.updatedAt);
  if (!Number.isFinite(at) || at > now + 60000) return null;
  return { count: value.count, updatedAt: value.updatedAt, stale: now - at > STALE_MS };
}
