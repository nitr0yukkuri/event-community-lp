import { siteConfig, sitemapXml, discordInviteCode } from '../../shared/site/seo.mjs';
export const prerender = true;
export function GET() {
  const config = siteConfig(
    import.meta.env.PUBLIC_SITE_URL,
    import.meta.env.PUBLIC_INDEXABLE,
    discordInviteCode(import.meta.env.PUBLIC_DISCORD_INVITE_CODE),
    import.meta.env.PUBLIC_GUIDES_INDEXABLE,
  );
  return new Response(sitemapXml(config), {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
}
