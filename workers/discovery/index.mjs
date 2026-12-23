import { discovery } from '../../shared/discovery/candidates.mjs';
import { processOne } from '../../shared/discovery/extract.mjs';
import { pollConnpass } from './connpass.mjs';
export async function tick(env, request = fetch, { connpassDue = true } = {}) {
  const discoveryEnabled = env.DISCOVERY_ENABLED === 'true';
  const connpassEnabled = env.CONNPASS_API_ENABLED === 'true';
  if (!env.EVENTS_DB) return { status: 'unconfigured' };
  const service = discovery(env.EVENTS_DB, {
    enabled: discoveryEnabled || connpassEnabled,
    policy: env.SOURCE_RULES,
  });
  await service.purgeExpired();
  if (!discoveryEnabled && !connpassEnabled) return { status: 'disabled' };

  const outcomes = [];
  if (connpassEnabled) {
    const status = connpassDue
      ? (await pollConnpass(service, env, { request })).status
      : 'not_due';
    outcomes.push(`connpass_${status}`);
  } else {
    outcomes.push('connpass_disabled');
  }
  if (!discoveryEnabled) return { status: outcomes.join(',') };
  for (let i = 0; i < 3; i++) {
    const result = await processOne(service, { policy: env.SOURCE_RULES, request });
    outcomes.push(result.status);
    if (result.status === 'idle') break;
  }
  return { status: outcomes.join(',') };
}
export default {
  fetch() {
    return new Response('Not Found', { status: 404 });
  },
  scheduled(event, env, ctx) {
    const scheduledAt = Number(event.scheduledTime);
    const connpassDue =
      Number.isFinite(scheduledAt) && new Date(scheduledAt).getUTCMinutes() === 0;
    ctx.waitUntil(
      tick(env, fetch, { connpassDue })
        .then((r) => console.log('discovery_tick', r.status))
        .catch(() => console.warn('discovery_tick_failed')),
    );
  },
};
