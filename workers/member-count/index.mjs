import { KEY, snapshot } from '../../shared/member-snapshot.mjs';
class RefreshError extends Error {}
export async function refresh(env, request = fetch, now = () => Date.now()) {
  const code = env.DISCORD_INVITE_CODE;
  if (typeof code !== 'string' || !/^[A-Za-z0-9-]{2,64}$/.test(code))
    throw new RefreshError('invite configuration missing');
  if (typeof env.MEMBERS_KV?.put !== 'function')
    throw new RefreshError('member snapshot binding missing');
  const url =
    'https://discord.com/api/v10/invites/' + encodeURIComponent(code) + '?with_counts=true';
  let response;
  try {
    response = await request(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
      headers: { 'User-Agent': 'EventCommunityLP/0.1' },
    });
  } catch {
    throw new RefreshError('discord unavailable');
  }
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw new RefreshError('discord status ' + response.status);
  }
  let value;
  try {
    const body = await response.json();
    value = snapshot(body.approximate_member_count, now());
  } catch {
    throw new RefreshError('invalid discord snapshot');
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
