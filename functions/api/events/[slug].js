import {detailApi} from '../../../shared/catalog/public-web.mjs';
export const onRequestGet=({request,env,params})=>detailApi(request,env,params.slug);
