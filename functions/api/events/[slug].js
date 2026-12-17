import { detailApi } from '../../../shared/site/catalog-web.mjs';
export const onRequestGet = ({ request, env, params }) => detailApi(request, env, params.slug);
