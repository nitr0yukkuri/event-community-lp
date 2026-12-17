// Single source of truth for the curated category list pages.
// Consumers: catalog-web (sitemap + index gate), workers/site (dispatch), workers/web (metrics
// route names) and the Pages Functions wrappers under functions/ (one file per path, because Pages
// routing is file based; test/route-table.test.mjs keeps those files in sync with this table).
export const categoryRoutes = Object.freeze({
  '/conferences/': Object.freeze({ category: 'conference' }),
  '/hackathons/': Object.freeze({ category: 'hackathon' }),
  '/meetups/': Object.freeze({ category: 'meetup' }),
  '/scholarships/': Object.freeze({ support: true }),
  '/events/kansai/': Object.freeze({ region: 'kansai' }),
  '/events/online/': Object.freeze({ format: 'online' }),
});

const withSlash = (path) => (path.replace(/\/+$/, '') || '') + '/';

// Fixed filters for a category path (with or without trailing slash), or null when `path` is not
// a category page. Returns a fresh object so callers can never mutate the shared table.
export function categoryFilter(path) {
  const key = withSlash(path);
  return Object.hasOwn(categoryRoutes, key) ? { ...categoryRoutes[key] } : null;
}

export const isCategoryPath = (path) => categoryFilter(path) !== null;
