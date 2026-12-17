import test from 'node:test';
import assert from 'node:assert/strict';
import * as facade from '../shared/site/catalog-web.mjs';

// catalog-web.mjs is a facade over shared/site/catalog/*. Callers (workers, Pages Functions,
// tests) depend on exactly these names; renaming or dropping one must be a deliberate change.
test('catalog-web keeps its public surface', () => {
  assert.deepEqual(Object.keys(facade).sort(), [
    'detailApi',
    'detailPage',
    'eventSchema',
    'listApi',
    'listPage',
    'naturalSearchPage',
    'scholarshipReportPage',
    'sitemapResponse',
    'summaryApi',
  ]);
  for (const name of Object.keys(facade)) assert.equal(typeof facade[name], 'function', name);
});
