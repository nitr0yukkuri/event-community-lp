export function siteApiRoutes(eventSlug) {
  if (!/^event-[a-f0-9-]{36}$/i.test(eventSlug))
    throw new Error('event slug must come from the local synthetic fixture');
  return [
    ['summary', '/api/events/summary', 'summary'],
    ['members', '/api/members', 'members'],
    ['list', '/api/events', 'list'],
    ['tag', '/api/events?tag=go', 'list'],
    ['keyword', '/api/events?q=Go', 'list'],
    ['combined', '/api/events?category=conference&tag=go&support=deadline_future', 'list'],
    ['deadline', '/api/events?sort=deadline', 'list'],
    ['page', '/api/events?page=2', 'list'],
    ['no_match', '/api/events?q=not-found-synthetic', 'list'],
    ['detail_api', '/api/events/' + eventSlug, 'detail'],
    ['list_html', '/events/', 'html'],
    ['category_html', '/conferences/', 'html'],
    ['detail_html', '/events/' + eventSlug + '/', 'html'],
    ['rss', '/events.xml', 'rss'],
    ['calendar', '/events.ics', 'calendar'],
    ['sitemap', '/sitemap.xml', 'sitemap'],
  ];
}
