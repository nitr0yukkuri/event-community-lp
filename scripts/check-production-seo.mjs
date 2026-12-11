import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync('dist/'+p,'utf8');
const html=read('index.html');
assert.match(html,/name="robots" content="index, follow, max-image-preview:large"/);
assert.match(html,/rel="canonical" href="https:\/\/community\.example\.net\//);
assert.match(html,/application\/ld\+json/);
assert.match(read('robots.txt'),/Sitemap: https:\/\/community\.example\.net\/sitemap\.xml/);
assert.doesNotMatch(read('sitemap.xml'),/guides\/|ai-tools\//);
assert.match(read('guides/find-tech-events/index.html'),/IT・技術イベントの探し方/);
assert.match(read('404.html'),/noindex/);
const png=readFileSync('dist/ogp.png');
assert.equal(png.readUInt32BE(16),1200);assert.equal(png.readUInt32BE(20),630);
assert.match(html,/og:image[^>]*https:\/\/community\.example\.net\/ogp\.png/);
console.log('Production configuration SEO assertions passed (synthetic build).');

for(const slug of ['student-hackathons','kansai-events','discord-event-discovery']){const p='guides/'+slug+'/';const h=read(p+'index.html');assert.ok(!read('sitemap.xml').includes(p));assert.match(h,/noindex, follow/);assert.ok(h.includes('BreadcrumbList'));assert.ok(h.includes('https://community.example.net/'+p));}
assert.ok(read('guides/index.html').includes('技術イベントの探し方・参加ガイド一覧'));
