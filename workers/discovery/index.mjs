import { discovery } from '../../shared/discovery/candidates.mjs';
import { processOne } from '../../shared/discovery/extract.mjs';
import { pollConnpass } from './connpass.mjs';
import { discoveryHealth } from '../../shared/discovery/health.mjs';
export async function tick(env, request = fetch) {
  const discoveryEnabled = env.DISCOVERY_ENABLED === 'true';
  const connpassEnabled = env.CONNPASS_API_ENABLED === 'true';
  if (!env.EVENTS_DB) return { status: 'unconfigured' };
  const service = discovery(env.EVENTS_DB, {
    enabled: discoveryEnabled || connpassEnabled,
    policy: env.SOURCE_RULES,
  });
  const purged = await service.purgeExpired();
  if (!discoveryEnabled && !connpassEnabled) return { status: 'disabled', purged };

  const outcomes = [];
  if (connpassEnabled) {
    // The D1 provider quota is the cadence gate; check each cron tick to absorb execution-time drift.
    const result = await pollConnpass(service, env, { request });
    const diagnostic =
      ['transport', 'timeout', 'fetch_type_error'].includes(result.diagnostic) ||
      /^http_(?:401|403|5\d{2})$/.test(result.diagnostic ?? '')
        ? `_${result.diagnostic}`
        : '';
    outcomes.push(`connpass_${result.status}${diagnostic}`);
  } else {
    outcomes.push('connpass_disabled');
  }
  if (!discoveryEnabled) return { status: outcomes.join(','), purged };
  for (let i = 0; i < 3; i++) {
    const result = await processOne(service, { policy: env.SOURCE_RULES, request });
    outcomes.push(result.status);
    if (result.status === 'idle') break;
  }
  return { status: outcomes.join(','), purged };
}
export default {
  fetch() {
    return new Response('Not Found', { status: 404 });
  },
  scheduled(event, env, ctx) {
    ctx.waitUntil(
      tick(env, fetch)
        .then(async (r) => {
          console.log('discovery_tick', r.status, { purged: r.purged ?? null });
          // No additional DB reads while both discovery modes are stopped.
          if (
            !env.EVENTS_DB ||
            (env.DISCOVERY_ENABLED !== 'true' && env.CONNPASS_API_ENABLED !== 'true')
          )
            return;
          try {
            console.log('discovery_health', await discoveryHealth(env.EVENTS_DB));
          } catch {
            // Telemetry failure must not turn successful processing into a retry.
            console.warn('discovery_health_failed');
          }
        })
        .catch(() => console.warn('discovery_tick_failed')),
    );
  },
};
