import {detailPage} from '../../shared/catalog/public-web.mjs';
export const onRequestGet=({request,env,params})=>detailPage(request,env,params.slug);
