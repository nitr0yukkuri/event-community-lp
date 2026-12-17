import { siteConfig, robotsText, discordInviteCode } from '../../shared/site/seo.mjs';
export const prerender = true;
export function GET() {
  const config = siteConfig(
    import.meta.env.PUBLIC_SITE_URL,
    import.meta.env.PUBLIC_INDEXABLE,
    discordInviteCode(import.meta.env.PUBLIC_DISCORD_INVITE_CODE),
  );
  return new Response(robotsText(config), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
