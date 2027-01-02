import { listPage } from '../../shared/site/catalog-web.mjs';
import { categoryFilter } from '../../shared/site/routes.mjs';
import { pagesCatalogPage } from '../../shared/site/analytics-response.mjs';
export const onRequestGet = pagesCatalogPage((request, env) =>
  listPage(request, env, categoryFilter('/events/kansai/')),
);
export const onRequestHead = onRequestGet;
