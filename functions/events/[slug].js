import { detailPage } from '../../shared/site/catalog-web.mjs';
export const onRequestGet = ({ request, env, params }) => detailPage(request, env, params.slug);
