import assert from 'node:assert/strict';
import test from 'node:test';
import { renderPage } from '../shared/site/html.mjs';
import { renderMobileTabBar } from '../shared/site/mobile-tabs.mjs';

const currentTab = (nav) => nav.match(/data-tab="([^"]+)" aria-current="page"/)?.[1] ?? null;

test('mobile tab bar marks the destination for every site section', () => {
  const cases = [
    ['/', 'home'],
    ['/events/', 'events'],
    ['/events/example/', 'events'],
    ['/conferences/', 'events'],
    ['/hackathons/example/', 'events'],
    ['/meetups/', 'events'],
    ['/scholarships/report/', 'events'],
    ['/guides/participating/', 'guides'],
    ['/about/', 'about'],
  ];

  for (const [path, expected] of cases) {
    const nav = renderMobileTabBar(path, '/events/', true);
    assert.equal(currentTab(nav), expected, path);
  }
});

test('mobile tab bar respects guide indexing and the home events anchor', () => {
  const noOptionalTabs = renderMobileTabBar('/events/', '/#events');
  assert.match(noOptionalTabs, /data-tab-count="3"/);
  assert.doesNotMatch(noOptionalTabs, /data-tab="discord"/);

  const guideOnly = renderMobileTabBar('/guides/participating/', '/events/', true);
  assert.match(guideOnly, /data-tab-count="4"/);

  const hiddenGuides = renderMobileTabBar(
    '/events/',
    '/#events',
    false,
    'https://discord.gg/test-code',
  );
  assert.match(hiddenGuides, /data-tab-count="4"/);
  assert.doesNotMatch(hiddenGuides, /href="\/guides\/"/);
  assert.match(hiddenGuides, /href="\/#events" data-tab="events" aria-current="page"/);
  assert.match(
    hiddenGuides,
    /href="https:\/\/discord\.gg\/test-code" data-tab="discord" rel="noopener noreferrer"/,
  );

  const visibleGuides = renderMobileTabBar(
    '/guides/participating/',
    '/events/',
    true,
    'https://discord.gg/test-code',
  );
  assert.match(visibleGuides, /data-tab-count="5"/);
  assert.match(visibleGuides, /href="\/guides\/" data-tab="guides" aria-current="page"/);
  assert.match(visibleGuides, /<script src="\/mobile-tabs\.js" defer><\/script>/);
});

test('mobile tab bar escapes its external Discord invite attribute', () => {
  const nav = renderMobileTabBar('/', '/events/', false, 'https://discord.gg/x" onclick="alert(1)');
  assert.match(
    nav,
    /href="https:\/\/discord\.gg\/x&quot; onclick=&quot;alert\(1\)" data-tab="discord"/,
  );
});

test('Worker-rendered fallback pages keep Events as their selected destination', () => {
  const page = renderPage({
    title: 'ページが見つかりません',
    description: 'ページが見つかりません',
    content: '<h1>ページが見つかりません</h1>',
  });
  assert.match(page, /data-tab="events" aria-current="page"/);
});
