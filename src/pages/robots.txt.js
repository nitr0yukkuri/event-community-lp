import { siteConfigFromEnv, robotsText } from '../../shared/site/seo.mjs';
export const prerender = true;
export function GET() {
  return new Response(robotsText(siteConfigFromEnv(import.meta.env)), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
