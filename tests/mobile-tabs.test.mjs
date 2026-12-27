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
    const nav = renderMobileTabBar(path, '/events/');
    assert.equal(currentTab(nav), expected, path);
    assert.match(nav, /href="\/guides\/" data-tab="guides"/);
  }
});

test('mobile tab bar always shows Guides and preserves the home events anchor', () => {
  const withoutInvite = renderMobileTabBar('/events/', '/#events');
  assert.match(withoutInvite, /data-tab-count="4"/);
  assert.match(withoutInvite, /href="\/guides\/" data-tab="guides"/);
  assert.doesNotMatch(withoutInvite, /data-tab="discord"/);
  assert.match(withoutInvite, /href="\/#events" data-tab="events" aria-current="page"/);

  const withInvite = renderMobileTabBar(
    '/guides/participating/',
    '/events/',
    'https://discord.gg/test-code',
  );
  assert.match(withInvite, /data-tab-count="5"/);
  assert.match(withInvite, /href="\/guides\/" data-tab="guides" aria-current="page"/);
  assert.match(
    withInvite,
    /href="https:\/\/discord\.gg\/test-code" data-tab="discord" rel="noopener noreferrer"/,
  );
  assert.match(withInvite, /<script src="\/mobile-tabs\.js" defer><\/script>/);
});

test('mobile tab bar escapes its external Discord invite attribute', () => {
  const nav = renderMobileTabBar('/', '/events/', 'https://discord.gg/x" onclick="alert(1)');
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
