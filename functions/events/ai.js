import { naturalSearchPage } from '../../shared/site/catalog-web.mjs';
import { pagesCatalogPage } from '../../shared/site/analytics-response.mjs';
export const onRequestGet = pagesCatalogPage((request, env) => naturalSearchPage(request, env));
export const onRequestHead = onRequestGet;
export const onRequestPost = onRequestGet;
