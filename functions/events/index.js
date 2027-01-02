import { listPage } from '../../shared/site/catalog-web.mjs';
import { pagesCatalogPage } from '../../shared/site/analytics-response.mjs';
export const onRequestGet = pagesCatalogPage((request, env) => listPage(request, env));
export const onRequestHead = onRequestGet;
