import {listPage} from '../../shared/catalog/public-web.mjs';
export const onRequestGet=({request,env})=>listPage(request,env,{category:'conference'});
