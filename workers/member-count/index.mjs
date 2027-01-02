import { KEY, readSnapshot, snapshot } from '../../shared/member-snapshot.mjs';

// The same owner's existing public profile updater is the sole Discord reader.
// This is an aggregate JSON source, not an arbitrary URL or a retry path.
const PROFILE_URL =
  'https://raw.githubusercontent.com/nitr0yukkuri/nitr0yukkuri/main/assets/discord-community.json';
const MAX_BYTES = 1024;
const TIMEOUT_MS = 5000;
class RefreshError extends Error {}

function profileSnapshot(body, now) {
  if (
    !Number.isFinite(now) ||
    !body ||
    body.source !== 'discord' ||
    Object.keys(body).length !== 3 ||
    typeof body.updatedAt !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|\+00:00)$/.test(body.updatedAt)
  )
    throw new RefreshError('invalid profile snapshot');
  const at = Date.parse(body.updatedAt);
  const normalized = snapshot(body.count, at);
  // Reject impossible calendar timestamps that Date.parse silently normalizes.
  const canonical = body.updatedAt
    .replace(/\+00:00$/, 'Z')
    .replace(/(?:\.(\d{1,3}))?Z$/, (_, digits = '') => `.${digits.padEnd(3, '0')}Z`);
  if (canonical !== normalized.updatedAt || !readSnapshot(normalized, now))
    throw new RefreshError('invalid profile snapshot');
  return normalized;
}

async function readProfile(request, now) {
  const controller = new AbortController();
  let response, reader, timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new RefreshError('profile timeout'));
    }, TIMEOUT_MS);
  });
  try {
    response = await Promise.race([
      request(PROFILE_URL, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: { Accept: 'application/json, text/plain' },
      }),
      deadline,
    ]);
    if (response.status !== 200 || response.redirected)
      throw new RefreshError('profile status ' + response.status);
    // raw.githubusercontent.com serves JSON files as text/plain.
    if (
      !/^(?:application\/json|text\/plain)(?:\s*;|$)/i.test(
        response.headers.get('Content-Type') ?? '',
      ) ||
      Number(response.headers.get('Content-Length')) > MAX_BYTES
    )
      throw new RefreshError('invalid profile response');
    reader = response.body?.getReader();
    if (!reader) throw new RefreshError('invalid profile response');
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let contents = '',
      bytes = 0,
      reads = 0;
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), deadline]);
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BYTES || ++reads > MAX_BYTES)
        throw new RefreshError('profile response too large');
      contents += decoder.decode(value, { stream: true });
    }
    return profileSnapshot(JSON.parse(contents + decoder.decode()), now());
  } catch (e) {
    controller.abort();
    void (reader ? reader.cancel() : response?.body?.cancel())?.catch(() => {});
    throw e instanceof RefreshError ? e : new RefreshError('profile unavailable or invalid');
  } finally {
    clearTimeout(timer);
    reader?.releaseLock();
  }
}

export async function refresh(env, request = fetch, now = () => Date.now()) {
  if (typeof env.MEMBERS_KV?.put !== 'function' || typeof env.MEMBERS_KV?.get !== 'function')
    throw new RefreshError('member snapshot binding missing');
  const value = await readProfile(request, now);
  let previous;
  try {
    previous = readSnapshot(await env.MEMBERS_KV.get(KEY, 'json'), now());
  } catch {
    throw new RefreshError('member snapshot read failed');
  }
  if (previous) {
    const at = Date.parse(value.updatedAt);
    const priorAt = Date.parse(previous.updatedAt);
    if (at < priorAt || (at === priorAt && value.count !== previous.count))
      throw new RefreshError('profile snapshot older or conflicting');
    if (at === priorAt) return value;
  }
  try {
    await env.MEMBERS_KV.put(KEY, JSON.stringify(value));
  } catch {
    throw new RefreshError('member snapshot write failed');
  }
  return value;
}
export default {
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(
      refresh(env).catch((e) =>
        console.warn(
          'member count refresh failed',
          e instanceof RefreshError ? e.message : 'unknown',
        ),
      ),
    );
  },
  fetch() {
    return new Response('Not Found', { status: 404 });
  },
};
