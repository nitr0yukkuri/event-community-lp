import {listApi} from '../../../shared/catalog/public-web.mjs';
export const onRequestGet=({request,env})=>listApi(request,env);
