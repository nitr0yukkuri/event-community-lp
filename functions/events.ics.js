import {feed} from '../shared/catalog/feeds.mjs';
export const onRequestGet=({request,env})=>feed(request,env,'ics');
