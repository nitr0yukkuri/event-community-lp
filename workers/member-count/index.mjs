import { KEY, snapshot } from '../../shared/member-snapshot.mjs';
export async function refresh(env, request = fetch, now = () => Date.now()) {
  const code = env.DISCORD_INVITE_CODE;
  if (typeof code !== 'string' || !/^[A-Za-z0-9-]{2,64}$/.test(code))
    throw Error('invite configuration missing');
  const url =
    'https://discord.com/api/v10/invites/' + encodeURIComponent(code) + '?with_counts=true';
  const response = await request(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
    headers: { 'User-Agent': 'EventCommunityLP/0.1' },
  });
  if (!response.ok) throw Error('discord status ' + response.status);
  const body = await response.json();
  const value = snapshot(body.approximate_member_count, now());
  await env.MEMBERS_KV.put(KEY, JSON.stringify(value));
  return value;
}
export default {
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(
      refresh(env).catch((e) =>
        console.warn('member count refresh failed', e instanceof Error ? e.message : 'unknown'),
      ),
    );
  },
  fetch() {
    return new Response('Not Found', { status: 404 });
  },
};
