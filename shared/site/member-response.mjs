import { KEY, readSnapshot } from '../member-snapshot.mjs';

export async function memberSnapshotResponse(env) {
  try {
    const data = readSnapshot(await env.MEMBERS_KV.get(KEY, 'json'));
    if (!data)
      return Response.json(
        { error: 'snapshot unavailable' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    return Response.json(data, {
      headers: {
        'Cache-Control': 'public, max-age=60, s-maxage=300',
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
