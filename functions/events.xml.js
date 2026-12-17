import { feed } from '../shared/site/catalog-feeds.mjs';
export const onRequestGet = ({ request, env }) => feed(request, env, 'rss');
