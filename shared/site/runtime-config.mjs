import { discordInviteCode, discordInviteUrl, siteConfig } from './seo.mjs';

export function siteConfigForRequest(env, request) {
  const code = discordInviteCode(env.PUBLIC_DISCORD_INVITE_CODE);
  const site = siteConfig(
    env.PUBLIC_SITE_URL,
    env.PUBLIC_INDEXABLE,
    code,
    env.PUBLIC_GUIDES_INDEXABLE,
  );
  const origin = new URL(request.url).origin;
  const enabled = env.CATALOG_ENABLED === 'true';
  return {
    ...site,
    enabled,
    indexable: enabled && site.indexable && origin === new URL(site.url).origin,
    invite: discordInviteUrl(code),
  };
}
