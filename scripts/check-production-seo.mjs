import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync('dist/' + p, 'utf8');
const html = read('index.html');
assert.match(html, /name="robots" content="index, follow, max-image-preview:large"/);
assert.match(html, /rel="canonical" href="https:\/\/community\.example\.net\//);
assert.match(html, /application\/ld\+json/);
assert.match(read('robots.txt'), /Sitemap: https:\/\/community\.example\.net\/sitemap\.xml/);
assert.doesNotMatch(read('sitemap.xml'), /ai-tools\//);
assert.match(html, /href="\/guides\/"[^>]*>イベントの探し方・参加ガイド/);
assert.match(read('guides/find-tech-events/index.html'), /IT・技術イベントの探し方/);
assert.match(read('404.html'), /noindex/);
const png = readFileSync('dist/ogp.png');
assert.equal(png.readUInt32BE(16), 1200);
assert.equal(png.readUInt32BE(20), 630);
assert.match(html, /og:image[^>]*https:\/\/community\.example\.net\/ogp\.png/);
console.log('Production configuration SEO assertions passed (synthetic build).');

for (const slug of ['student-hackathons', 'kansai-events', 'discord-event-discovery']) {
  const p = 'guides/' + slug + '/';
  const h = read(p + 'index.html');
  assert.ok(read('sitemap.xml').includes(p));
  assert.match(h, /name="robots" content="index, follow, max-image-preview:large"/);
  assert.ok(h.includes('BreadcrumbList'));
  assert.ok(h.includes('https://community.example.net/' + p));
}
assert.ok(read('guides/index.html').includes('技術イベントの探し方・参加ガイド一覧'));
for (const slug of [
  'guides',
  'find-tech-events',
  'student-support',
  'first-conference',
  'student-hackathons',
  'kansai-events',
  'discord-event-discovery',
]) {
  const route = slug === 'guides' ? '/guides/' : '/guides/' + slug + '/';
  assert.ok(read('sitemap.xml').includes('https://community.example.net' + route));
}

// Structural audit of every built page (synthetic production build). Guards against thin
// metadata and sitemap/robots drift; it does not measure rankings or indexing.
import { readdirSync, statSync } from 'node:fs';
const walk = (d) =>
  readdirSync(d).flatMap((f) => {
    const p = d + '/' + f;
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.html') ? [p] : [];
  });
const sitemapPaths = [...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map(
  (m) => new URL(m[1]).pathname,
);
for (const file of walk('dist')) {
  const route =
    '/' +
    file
      .slice('dist/'.length)
      .replace(/index\.html$/, '')
      .replace(/^404\.html$/, '404');
  const h = readFileSync(file, 'utf8');
  const robots = (h.match(/name="robots" content="([^"]*)"/) || [])[1];
  assert.ok(robots, route + ': robots meta missing');
  assert.equal((h.match(/<h1[\s>]/g) || []).length, 1, route + ': exactly one h1');
  const indexable = /^index,/.test(robots);
  assert.equal(
    sitemapPaths.includes(route),
    indexable,
    route + ': sitemap membership must equal indexability',
  );
  if (route === '/404') continue;
  const description = (h.match(/name="description"\s+content="([^"]*)"/) || [])[1];
  assert.ok(
    description && description.length >= 40,
    route + ': description must be at least 40 characters',
  );
  assert.ok(description.length <= 160, route + ': description must be at most 160 characters');
  const title = (h.match(/<title>([^<]*)<\/title>/) || [])[1];
  assert.ok(title && title.length >= 10 && title.length <= 70, route + ': title length');
  if (route !== '/offline.html') {
    assert.match(
      h,
      new RegExp(
        'rel="canonical" href="https://community\\.example\\.net' + route.replace(/\//g, '\\/') + '"',
      ),
      route + ': self canonical',
    );
    assert.match(h, /name="twitter:(card|title)"/, route + ': twitter meta');
  }
}
for (const route of sitemapPaths)
  assert.ok(
    sitemapPaths.filter((r) => r === route).length === 1,
    route + ': duplicate sitemap entry',
  );
console.log('Per-page SEO structure audit passed (' + walk('dist').length + ' pages).');
