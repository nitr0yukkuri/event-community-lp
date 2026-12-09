import {naturalSearchPage} from '../../shared/catalog/public-web.mjs';
export const onRequestGet=({request,env})=>naturalSearchPage(request,env);
export const onRequestPost=({request,env})=>naturalSearchPage(request,env);
