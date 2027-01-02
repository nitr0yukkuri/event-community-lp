import { readSnapshot, STALE_MS } from '../../shared/member-snapshot.mjs';

// Pages needs no read/write KV binding. This is the fixed public aggregate
// endpoint operated by the Site Worker, not a URL derived from the request.
const UPSTREAM = 'https://event-community-lp.tsaba.workers.dev/api/members';
const TIMEOUT_MS = 3000;
const MAX_BYTES = 1024;
const unavailable = () =>
  Response.json(
    { error: 'snapshot unavailable' },
    { status: 503, headers: { 'Cache-Control': 'no-store' } },
  );

function cacheControl(response, data, now) {
  // Recognize the Site Worker's existing public cache contract only. Never
  // broaden an unknown cache policy or renew the age of a cached upstream.
  const match = /^public, max-age=(\d+), s-maxage=(\d+)$/.exec(
    response.headers.get('Cache-Control') ?? '',
  );
  const age = response.headers.get('Age') ?? '0';
  if (!match || !/^\d+$/.test(age)) return 'no-store';
  const seconds = [Number(age), Number(match[1]), Number(match[2])];
  if (!seconds.every(Number.isSafeInteger)) return 'no-store';
  const [ageSeconds, maxAge, sharedAge] = seconds;
  const remaining = data.stale
    ? 300
    : Math.max(0, Math.floor((Date.parse(data.updatedAt) + STALE_MS - now) / 1000));
  const ttl = (max, upstream) => Math.max(0, Math.min(max, remaining, upstream - ageSeconds));
  return `public, max-age=${ttl(60, maxAge)}, s-maxage=${ttl(300, sharedAge)}`;
}

export async function onRequestGet() {
  const controller = new AbortController();
  let timer, response, reader;
  // One deadline for both the fetch and body consumption. No retry, storage,
  // Discord fetch, or forwarding of incoming URL, headers, cookies or identity.
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('member snapshot timeout'));
    }, TIMEOUT_MS);
  });
  try {
    response = await Promise.race([
      fetch(UPSTREAM, {
        method: 'GET',
        // 'manual' also works on an existing Pages deployment without new compatibility flags.
        redirect: 'manual',
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      }),
      deadline,
    ]);
    if (
      response.status !== 200 ||
      response.redirected ||
      !/^application\/json(?:\s*;|$)/i.test(response.headers.get('Content-Type') ?? '') ||
      Number(response.headers.get('Content-Length')) > MAX_BYTES
    )
      throw Error('invalid member response');

    reader = response.body?.getReader();
    if (!reader) throw Error('missing member body');
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let text = '',
      bytes = 0,
      reads = 0;
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), deadline]);
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BYTES || ++reads > MAX_BYTES) throw Error('member body too large');
      text += decoder.decode(value, { stream: true });
    }
    const value = JSON.parse(text + decoder.decode());
    const now = Date.now();
    const data = readSnapshot(value, now);
    if (
      !data ||
      typeof value.stale !== 'boolean' ||
      Object.keys(value).length !== 3 ||
      new Date(data.updatedAt).toISOString() !== data.updatedAt
    )
      throw Error('invalid member snapshot');
    // A snapshot can age across the staleness boundary while in transit.
    data.stale ||= value.stale;
    return Response.json(data, {
      headers: {
        'Cache-Control': cacheControl(response, data, now),
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    controller.abort();
    void (reader ? reader.cancel() : response?.body?.cancel())?.catch(() => {});
    return unavailable();
  } finally {
    clearTimeout(timer);
    reader?.releaseLock();
  }
}
