import { listPage } from '../../shared/site/catalog-web.mjs';
export const onRequestGet = ({ request, env }) =>
  listPage(request, env, { category: 'conference' });
