import {sitemapResponse} from '../shared/catalog/public-web.mjs';
export const onRequestGet=({request,env,next})=>sitemapResponse(request,env,next);
