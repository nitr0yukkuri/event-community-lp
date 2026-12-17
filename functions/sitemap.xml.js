import { sitemapResponse } from '../shared/site/catalog-web.mjs';
export const onRequestGet = ({ request, env, next }) => sitemapResponse(request, env, next);
