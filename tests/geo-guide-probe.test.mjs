import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  dynamicSitemapPaths,
  missingPartialGuideRoutes,
} from '../geo/audit.mjs';

const guideRoutes = ['/guides/', '/guides/student-support/'];

test('guide routes are excluded from dynamic sampling', () => {
  const dynamic = dynamicSitemapPaths(
    ['/', '/events/example/', ...guideRoutes],
    ['/'],
    guideRoutes,
  );
  assert.deepEqual(dynamic, ['/events/example/']);
});

test('guide sitemap coverage may be disabled or complete', () => {
  assert.deepEqual(missingPartialGuideRoutes(['/'], guideRoutes), []);
  assert.deepEqual(
    missingPartialGuideRoutes(['/', ...guideRoutes], guideRoutes),
    [],
  );
});

test('partial guide sitemap coverage reports missing routes', () => {
  const partial = ['/', guideRoutes[0]];
  const missing = missingPartialGuideRoutes(partial, guideRoutes);
  assert.deepEqual(missing, [guideRoutes[1]]);
});
