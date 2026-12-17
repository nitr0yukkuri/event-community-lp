import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  auditRobots,
  auditSitemap,
  auditHtml,
  auditTarget,
  dynamicSitemapPaths,
  missingPartialGuideRoutes,
} from '../geo/audit.mjs';
const origin = 'https://community.example.net';
test('robots rejects blanket disallow despite valid sitemap', () => {
  assert.ok(
    auditRobots('User-agent: *\nDisallow: /\nSitemap: ' + origin + '/sitemap.xml', origin).length,
  );
  assert.deepEqual(
    auditRobots('User-agent: *\nAllow: /\nSitemap: ' + origin + '/sitemap.xml', origin),
    [],
  );
});
test('sitemap rejects missing and duplicate or foreign routes', () => {
  const xml = (paths) =>
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    paths.map((x) => '<url><loc>' + x + '</loc></url>').join('') +
    '</urlset>';
  assert.ok(auditSitemap(xml([origin + '/']), origin, ['/', '/guides/']).problems.length);
  assert.ok(
    auditSitemap(xml([origin + '/', origin + '/', 'https://evil.example/']), origin, ['/']).problems
      .length,
  );
  assert.deepEqual(
    auditSitemap(xml([origin + '/', origin + '/guides/']), origin, ['/', '/guides/']).problems,
    [],
  );
});
test('attribute order and targeted noindex detected', () => {
  const page = '<link href="' + origin + '/" rel="canonical"><h1>Title</h1>';
  assert.deepEqual(auditHtml(page, new Headers(), origin + '/'), []);
  assert.ok(
    auditHtml(page + '<meta content="noindex" name="Googlebot">', new Headers(), origin + '/')
      .length,
  );
});
test('operator probe cannot follow network-path references or commented headings', () => {
  const xml =
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>' +
    origin +
    '//example.org/test</loc></url></urlset>';
  assert.ok(auditSitemap(xml, origin, []).problems.length);
  for (const path of ['//example.org/test', '/\\example.org', 'https://example.org/'])
    assert.throws(() => auditTarget(path, origin));
  assert.ok(
    auditHtml(
      '<!-- <link rel="canonical" href="' + origin + '/"><h1>fake</h1> -->',
      new Headers(),
      origin + '/',
    ).length,
  );
});

test('guide routes are not counted or sampled as dynamic event pages', () => {
  const guides = ['/guides/', '/guides/student-support/'];
  assert.deepEqual(
    dynamicSitemapPaths(['/', '/events/example/', ...guides], ['/'], guides),
    ['/events/example/'],
  );
});
test(
  'guide sitemap coverage is optional when disabled and complete when enabled',
  () => {
    const guides = ['/guides/', '/guides/student-support/'];
    assert.deepEqual(missingPartialGuideRoutes(['/'], guides), []);
    assert.deepEqual(missingPartialGuideRoutes(['/', ...guides], guides), []);
    assert.deepEqual(
      missingPartialGuideRoutes(['/', guides[0]], guides),
      [guides[1]],
    );
  },
);
