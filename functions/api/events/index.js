import { listApi } from '../../../shared/site/catalog-web.mjs';
export const onRequestGet = ({ request, env }) => listApi(request, env);
