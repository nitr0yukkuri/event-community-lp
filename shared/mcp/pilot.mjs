// Authenticated, short-lived pilot mode only. Never accept the credential in a URL.
export const PILOT_MODE = 'private_bearer';
export const PILOT_DAILY_LIMIT = 20;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const tokenPattern = /^[A-Za-z0-9_-]{43,128}$/;
export function validPilotToken(value) {
  return typeof value === 'string' && tokenPattern.test(value);
}
export function pilotActive(env, now = Date.now()) {
  const raw = env.MCP_PILOT_EXPIRES_AT;
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(raw)) return false;
  const expires = Date.parse(raw);
  if (!Number.isFinite(expires) || new Date(expires).toISOString() !== raw.replace(/Z$/, '.000Z'))
    return false;
  return (
    expires > now &&
    expires - now <= WEEK_MS &&
    validPilotToken(env.MCP_PILOT_TOKEN) &&
    env.MCP_SKILLS_ENABLED !== 'true' &&
    env.MCP_SKILLS_LICENSE_APPROVED !== 'true'
  );
}
export async function matchesPilotToken(request, expected) {
  const match = /^Bearer ([A-Za-z0-9_-]{43,128})$/i.exec(
    request.headers.get('Authorization') ?? '',
  );
  if (!match || !validPilotToken(expected)) return false;
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(match[1])),
    crypto.subtle.digest('SHA-256', encoder.encode(expected)),
  ]);
  const left = new Uint8Array(a),
    right = new Uint8Array(b);
  let different = 0;
  for (let i = 0; i < left.length; i++) different |= left[i] ^ right[i];
  return different === 0;
}
