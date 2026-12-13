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

test('the homepage does not request the member-count API', async ({page}) => {
  const unexpected: string[] = [];
  page.on('request', request => {
    if (/\/api\/members(\?|$)/.test(request.url())) unexpected.push(request.url());
  });
  if (process.env.PUBLIC_CATALOG_ENABLED === 'true') {
    await page.route('**/api/events/summary', route => route.fulfill({json: {latest: []}}));
  }
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  expect(unexpected).toEqual([]);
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

test('reduced motion keeps the decorative visual static without starting a worker', async ({page}) => {
  await page.emulateMedia({reducedMotion: 'reduce'});
  let started = false;
  page.on('request', request => { if (request.url().endsWith('/graphics-worker.mjs')) started = true; });
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await expect(page.locator('#hero-visual')).toHaveAttribute('data-renderer', 'static');
  expect(started).toBe(false);
});

test('GPU ready, reduced motion and restart preserve a usable canvas', async ({page}) => {
  await page.addInitScript(() => {
    class MockWorker {
      onmessage: ((event: {data: {type: string}}) => void) | null = null;
      onerror = null;
      onmessageerror = null;
      postMessage(message: {type: string}) {
        if (message.type === 'init') setTimeout(() => this.onmessage?.({data: {type: 'ready'}}), 10);
      }
      terminate() {}
    }
    (window as any).Worker = MockWorker;
  });
  await page.goto('/');
  const visual = page.locator('#hero-visual');
  await expect(visual).toHaveAttribute('data-renderer', 'webgpu');
  await page.emulateMedia({reducedMotion: 'reduce'});
  await expect(visual).toHaveAttribute('data-renderer', 'static');
  await page.emulateMedia({reducedMotion: 'no-preference'});
  await expect(visual).toHaveAttribute('data-renderer', 'webgpu');
  await expect(page.getByRole('link', {name: 'Discordに参加する'})).toBeVisible();
});

test('worker failure returns to the static visual', async ({page}) => {
  await page.addInitScript(() => {
    class MockWorker {
      onmessage: ((event: {data: {type: string}}) => void) | null = null;
      onerror = null;
      onmessageerror = null;
      postMessage(message: {type: string}) {
        if (message.type === 'init') setTimeout(() => { (window as any).__gpuFailed = true; this.onmessage?.({data: {type: 'error'}}); }, 10);
      }
      terminate() {}
    }
    (window as any).Worker = MockWorker;
  });
  await page.goto('/');
  await page.waitForFunction(() => (window as any).__gpuFailed === true);
  await expect(page.locator('#hero-visual')).toHaveAttribute('data-renderer', 'static');
  await expect(page.locator('#hero-particles')).toHaveCount(1);
  await expect(page.getByRole('link', {name: 'Discordに参加する'})).toBeVisible();
});

test('WebGPU renders changing frames', async ({page}) => {
  test.skip(process.env.GPU_TEST !== '1', 'requires a working WebGPU adapter');
  await page.goto('/');
  const visual = page.locator('#hero-visual');
  await expect(visual).toHaveAttribute('data-renderer', 'webgpu', {timeout: 20000});
  for (const viewport of [{width: 1365, height: 900}, {width: 375, height: 812}]) {
    await page.setViewportSize(viewport);
    await expect(visual).toHaveAttribute('data-renderer', 'webgpu');
    await page.waitForTimeout(1000);
    const first = await visual.screenshot();
    await page.waitForTimeout(1200);
    const second = await visual.screenshot();
    expect(first.equals(second)).toBe(false);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
  }
});
