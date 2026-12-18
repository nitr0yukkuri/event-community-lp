import { siteConfigFromEnv } from './seo.mjs';

export function siteConfigForRequest(env, request) {
  const site = siteConfigFromEnv(env);
  const origin = new URL(request.url).origin;
  const enabled = env.CATALOG_ENABLED === 'true';
  return {
    ...site,
    enabled,
    indexable: enabled && site.indexable && origin === new URL(site.url).origin,
  };
}
