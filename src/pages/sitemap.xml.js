import {siteConfig,sitemapXml} from '../lib/seo.mjs';
export const prerender=true;
export function GET(){const config=siteConfig(import.meta.env.PUBLIC_SITE_URL,import.meta.env.PUBLIC_INDEXABLE,import.meta.env.PUBLIC_DISCORD_INVITE_CODE);return new Response(sitemapXml(config),{headers:{'Content-Type':'application/xml; charset=utf-8'}});}
