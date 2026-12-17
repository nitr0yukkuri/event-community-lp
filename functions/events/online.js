import { listPage } from '../../shared/site/catalog-web.mjs';
import { categoryFilter } from '../../shared/site/routes.mjs';
export const onRequestGet = ({ request, env }) =>
  listPage(request, env, categoryFilter('/events/online/'));
