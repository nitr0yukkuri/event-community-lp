import { detailPage } from '../../shared/site/catalog-web.mjs';
import { pagesCatalogPage } from '../../shared/site/analytics-response.mjs';
export const onRequestGet = pagesCatalogPage((request, env, params) =>
  detailPage(request, env, params.slug),
);
export const onRequestHead = onRequestGet;
