import { discovery } from '../../shared/discovery/candidates.mjs';
import { processOne } from '../../shared/discovery/extract.mjs';
import { pollConnpass } from './connpass.mjs';
export async function tick(env, request = fetch) {
  const enabled = env.DISCOVERY_ENABLED === 'true';
  if (!env.EVENTS_DB) return { status: 'unconfigured' };
  const service = discovery(env.EVENTS_DB, { enabled, policy: env.SOURCE_RULES });
  await service.purgeExpired();
  if (!enabled) return { status: 'disabled' };
  const connpass = await pollConnpass(service, env, { request });
  const outcomes = [`connpass_${connpass.status}`];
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
  scheduled(_event, env, ctx) {
    ctx.waitUntil(
      tick(env)
        .then((r) => console.log('discovery_tick', r.status))
        .catch(() => console.warn('discovery_tick_failed')),
    );
  },
};
