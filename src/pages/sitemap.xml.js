import { siteConfigFromEnv, sitemapXml } from '../../shared/site/seo.mjs';
export const prerender = true;
export function GET() {
  return new Response(sitemapXml(siteConfigFromEnv(import.meta.env)), {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
}
