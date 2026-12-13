import {test, expect} from '@playwright/test';

test('community introduction and invitation work without JavaScript', async ({browser}) => {
  const context = await browser.newContext({javaScriptEnabled: false});
  try {
    const page = await context.newPage();
    await page.goto('/');
    await expect(page.getByRole('heading', {level: 1})).toContainText('技術イベント');
    await expect(page.getByRole('heading', {name: '共有されたイベント'})).toBeVisible();
    if (process.env.PUBLIC_CATALOG_ENABLED === 'true') {
      await expect(page.getByRole('link', {name: 'すべてのイベントを見る'})).toHaveAttribute('href', '/events/');
    } else if (process.env.PUBLIC_EVENT_PREVIEW !== 'false' && process.env.PUBLIC_INDEXABLE !== 'true') {
      await expect(page.getByText('手動で確認した仮掲載です', {exact: false})).toBeVisible();
      await expect(page.getByRole('heading', {name: 'ハッカソン'})).toBeVisible();
      await expect(page.getByRole('link', {name: /58ハッカソン2027/})).toHaveAttribute('href', 'https://58hackathon.connpass.com/event/415417/');
    } else {
      await expect(page.getByRole('heading', {name: 'Webでのイベント掲載は準備中です'})).toBeVisible();
      await expect(page.getByRole('link', {name: 'Discordに参加して情報を見る'})).toHaveAttribute('href', 'https://discord.gg/' + (process.env.PUBLIC_DISCORD_INVITE_CODE ?? 'ZUzsuH3cuA'));
    }
    const code = process.env.PUBLIC_DISCORD_INVITE_CODE ?? 'ZUzsuH3cuA';
    const invite = page.getByRole('link', {name: 'Discordに参加する'});
    await expect(invite).toHaveCount(1);
    await expect(invite).toHaveAttribute('href', 'https://discord.gg/' + code);
  } finally {
    await context.close();
  }
});

test('the guide page has consistent navigation and no self-link in its policy', async ({page}) => {
  await page.goto('/about/');
  await expect(page.getByRole('navigation', {name: 'メインナビゲーション'}).getByRole('link', {name: 'イベント情報'})).toHaveAttribute('href', '/#events');
  await expect(page.locator('main a[href="/about/"]')).toHaveCount(0);
});

test('mobile layout remains usable without horizontal overflow', async ({page}) => {
  await page.setViewportSize({width: 375, height: 812});
  await page.goto('/');
  await expect(page.getByRole('link', {name: 'Discordに参加する'})).toBeVisible();
  await expect(page.getByRole('heading', {name: '共有されたイベント'})).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test('the homepage shows the current member snapshot without starting the graphics worker', async ({page}) => {
  const unexpected: string[] = [];
  let memberApiCalls = 0;
  page.on('request', request => {
    if (/\/graphics-worker\.mjs(\?|$)/.test(request.url())) unexpected.push(request.url());
    if (/\/api\/members(\?|$)/.test(request.url())) memberApiCalls += 1;
  });
  await page.route('**/api/members', route => route.fulfill({json: {count: 221, updatedAt: new Date(Date.now() - 60_000).toISOString(), stale: false}}));
  if (process.env.PUBLIC_CATALOG_ENABLED === 'true') {
    await page.route('**/api/events/summary', route => route.fulfill({json: {latest: []}}));
  }
  await page.goto('/');
  await expect(page.locator('#member-count')).toHaveText('221人');
  await expect(page.locator('#member-count-updated')).toContainText('取得');
  await page.waitForLoadState('networkidle');
  expect(unexpected).toEqual([]);
  expect(memberApiCalls).toBe(1);
});

test('the homepage never presents a fallback member count when the snapshot is unavailable', async ({page}) => {
  await page.route('**/api/members', route => route.fulfill({status: 503, json: {error: 'snapshot unavailable'}}));
  await page.goto('/');
  await expect(page.locator('#member-count')).toHaveText('現在確認できません');
  await expect(page.locator('#member-count-updated')).toContainText('Discord');
});

test('shared event preview renders safe links and preserves important status', async ({page}) => {
  test.skip(process.env.PUBLIC_CATALOG_ENABLED !== 'true', 'catalog build flag required');
  await page.route('**/api/events/summary', route => route.fulfill({json: {latest: [
    {slug: 'event-12345678-1234-1234-1234-123456789abc', name: '<script>event</script>', start: '2027-01-20T10:00+09:00', category: 'meetup', format: 'online', support: 'yes', event_recheck_required: true},
    {slug: 'event-12345678-1234-1234-1234-123456789abd', name: '確認が古いイベント', start: '2027-01-21T10:00+09:00', stale: true},
    {slug: 'https://evil.example/', name: 'invalid event'}
  ]}}));
  await page.goto('/');
  const link = page.getByRole('link', {name: /<script>event<\/script>/});
  await expect(link).toHaveAttribute('href', '/events/event-12345678-1234-1234-1234-123456789abc/');
  await expect(link).toContainText('2027年1月20日 10:00');
  await expect(link).toContainText('オンライン');
  await expect(link).toContainText('学生支援あり');
  await expect(link).toContainText('公式情報を再確認');
  await expect(page.getByRole('link', {name: /確認が古いイベント/})).toContainText('公式情報の確認から時間が経過');
  await expect(page.locator('#latest-events script')).toHaveCount(0);
  await expect(page.locator('#latest-events')).not.toContainText('invalid event');
});

test('shared event empty and failed states remain explicit', async ({page}) => {
  test.skip(process.env.PUBLIC_CATALOG_ENABLED !== 'true', 'catalog build flag required');
  await page.route('**/api/events/summary', route => route.fulfill({json: {latest: []}}));
  await page.goto('/');
  await expect(page.locator('#latest-status')).toContainText('公開済みの共有イベントはまだありません');
  await page.unroute('**/api/events/summary');
  await page.route('**/api/events/summary', route => route.fulfill({status: 503}));
  await page.reload();
  await expect(page.locator('#latest-status')).toContainText('イベントを取得できませんでした');
  await expect(page.getByRole('link', {name: 'すべてのイベントを見る'})).toHaveAttribute('href', '/events/');
});

test('the headline does not leave its ending alone on a narrow screen', async ({page}) => {
  await page.setViewportSize({width: 320, height: 720});
  await page.goto('/');
  expect(await page.evaluate(() => {
    const heading = document.querySelector('h1');
    const last = heading?.lastChild;
    if (!last || last.nodeType !== Node.TEXT_NODE || !last.textContent) return false;
    const length = last.textContent.length;
    const before = document.createRange();
    before.setStart(last, length - 3); before.setEnd(last, length - 2);
    const ending = document.createRange();
    ending.setStart(last, length - 2); ending.setEnd(last, length);
    return before.getBoundingClientRect().top === ending.getBoundingClientRect().top;
  })).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('manual event preview is explicitly marked and not indexable', async ({page}) => {
  test.skip(process.env.PUBLIC_CATALOG_ENABLED === 'true' || process.env.PUBLIC_EVENT_PREVIEW === 'false' || process.env.PUBLIC_INDEXABLE === 'true', 'non-indexable no-catalog build required');
  await page.goto('/');
  for (const label of ['カンファレンス', '勉強会・LT', 'ハッカソン']) {
    await expect(page.getByRole('heading', {name: label, exact: true})).toBeVisible();
  }
  await expect(page.locator('.provisional-item')).toHaveCount(6);
  await expect(page.getByText('手動で確認した仮掲載です', {exact: false})).toContainText('自動更新はありません');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, follow');
});
