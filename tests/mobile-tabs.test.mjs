import assert from 'node:assert/strict';
import test from 'node:test';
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
  const hiddenGuides = renderMobileTabBar('/events/', '/#events', false);
  assert.match(hiddenGuides, /data-tab-count="3"/);
  assert.doesNotMatch(hiddenGuides, /href="\/guides\/"/);
  assert.match(hiddenGuides, /href="\/#events" data-tab="events" aria-current="page"/);

  const visibleGuides = renderMobileTabBar('/guides/participating/', '/events/', true);
  assert.match(visibleGuides, /data-tab-count="4"/);
  assert.match(visibleGuides, /href="\/guides\/" data-tab="guides" aria-current="page"/);
  assert.match(visibleGuides, /<script src="\/mobile-tabs\.js" defer><\/script>/);
});
