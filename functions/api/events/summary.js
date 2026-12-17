import { summaryApi } from '../../../shared/site/catalog-web.mjs';
export const onRequestGet = ({ request, env }) => summaryApi(request, env);
