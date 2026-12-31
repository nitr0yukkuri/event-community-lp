import { KEY, readSnapshot, STALE_MS } from '../member-snapshot.mjs';

export async function memberSnapshotResponse(env) {
  try {
    const value = await env.MEMBERS_KV.get(KEY, 'json');
    const now = Date.now();
    const data = readSnapshot(value, now);
    if (!data)
      return Response.json(
        { error: 'snapshot unavailable' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    // A fresh response cached past the staleness boundary would mislabel
    // an old snapshot. Keep the usual TTL unless the boundary is nearer.
    const remaining = data.stale
      ? 300
      : Math.max(0, Math.floor((Date.parse(data.updatedAt) + STALE_MS - now) / 1000));
    return Response.json(data, {
      headers: {
        'Cache-Control': `public, max-age=${Math.min(60, remaining)}, s-maxage=${Math.min(300, remaining)}`,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return Response.json(
      { error: 'snapshot unavailable' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
