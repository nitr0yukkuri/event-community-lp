import { test, expect } from '@playwright/test';

test('community introduction and invitation work without JavaScript', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('次の技術イベントを、');
    await expect(page.getByRole('heading', { name: 'イベント情報' })).toBeVisible();
    if (process.env.PUBLIC_CATALOG_ENABLED === 'true') {
      await expect(page.getByRole('navigation', { name: 'イベントの探し方' })).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'すべてのイベントを見る' })).toHaveAttribute(
        'href',
        '/events/',
      );
    } else {
      await expect(
        page.getByRole('heading', { name: 'Webでのイベント掲載は準備中です' }),
      ).toBeVisible();
      const guides = page.getByRole('navigation', { name: 'イベントの探し方' });
      await expect(guides).toBeVisible();
      await expect(guides.getByRole('link', { name: '学生支援・スカラシップ' })).toHaveAttribute(
        'href',
        '/guides/student-support/',
      );
      await expect(guides.getByRole('link', { name: '大阪・関西のイベント' })).toHaveAttribute(
        'href',
        '/guides/kansai-events/',
      );
      await expect(guides.getByRole('link', { name: '学生向けハッカソン' })).toHaveAttribute(
        'href',
        '/guides/student-hackathons/',
      );
      await expect(guides.getByRole('link', { name: 'すべてのガイドを見る' })).toHaveAttribute(
        'href',
        '/guides/',
      );
      await expect(page.getByRole('link', { name: 'Discordに参加して情報を見る' })).toHaveCount(0);
    }
    const code = process.env.PUBLIC_DISCORD_INVITE_CODE ?? 'tkA5DDuqy5';
    const invite = page.getByRole('link', { name: 'Discordに参加する' });
    await expect(invite).toHaveCount(1);
    await expect(invite).toHaveAttribute('href', 'https://discord.gg/' + code);
  } finally {
    await context.close();
  }
});

test('pre-publication guide entry is responsive, navigable, and does not request the catalog', async ({
  browser,
}) => {
  test.skip(process.env.PUBLIC_CATALOG_ENABLED === 'true', 'catalog-disabled build required');
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    const requests: string[] = [];
    page.on('request', (request) => requests.push(request.url()));
    for (const width of [320, 375, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/');
      const guides = page.getByRole('navigation', { name: 'イベントの探し方' });
      await expect(guides.getByRole('link')).toHaveCount(4);
      await expect(guides.getByRole('link', { name: '学生支援・スカラシップ' })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      await guides.getByRole('link', { name: '学生支援・スカラシップ' }).click();
      await expect(page.getByRole('heading', { level: 1 })).toContainText('学生支援');
    }
    expect(requests.some((url) => url.includes('/api/events'))).toBe(false);
  } finally {
    await context.close();
  }
});

test('the guide page has consistent navigation and no self-link in its policy', async ({
  page,
}) => {
  await page.goto('/about/');
  await expect(
    page
      .getByRole('navigation', { name: 'メインナビゲーション' })
      .getByRole('link', { name: 'イベント情報' }),
  ).toHaveAttribute('href', '/#events');
  await expect(page.locator('main a[href="/about/"]')).toHaveCount(0);
});

test('mobile layout remains usable without horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Discordに参加する' })).toBeVisible();
  const mobileNav = page.getByRole('navigation', { name: 'スマートフォン用ナビゲーション' });
  await expect(mobileNav).toBeVisible();
  await expect(mobileNav.getByRole('link', { name: 'ガイド' })).toHaveAttribute('href', '/guides/');
  await expect(mobileNav.getByRole('link', { name: 'ホーム' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(mobileNav.getByRole('link', { name: 'Discord' })).toHaveAttribute(
    'href',
    'https://discord.gg/' + (process.env.PUBLIC_DISCORD_INVITE_CODE ?? 'tkA5DDuqy5'),
  );
  if (process.env.PUBLIC_CATALOG_ENABLED !== 'true') {
    await mobileNav.getByRole('link', { name: 'イベント' }).click();
    await expect(page).toHaveURL(/#events$/);
    await expect(mobileNav.getByRole('link', { name: 'イベント' })).toHaveAttribute(
      'aria-current',
      'location',
    );
  }
  await page.setViewportSize({ width: 320, height: 812 });
  await expect(page.getByRole('heading', { name: 'イベント情報' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('homepage does not fetch member statistics or load graphics assets', async ({ page }) => {
  const unexpected: string[] = [];
  page.on('request', (request) => {
    if (/\/(?:graphics-worker\.mjs|wasm\/graphics[^/?]*|api\/members)(?:\?|$)/.test(request.url()))
      unexpected.push(request.url());
  });
  if (process.env.PUBLIC_CATALOG_ENABLED === 'true') {
    await page.route('**/api/events?window=1', (route) => route.fulfill({ json: { events: [] } }));
  }
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Discordに参加する' })).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(page.locator('#member-count')).toHaveCount(0);
  expect(unexpected).toEqual([]);
});

test('shared event preview renders safe links and preserves important status', async ({ page }) => {
  test.skip(process.env.PUBLIC_CATALOG_ENABLED !== 'true', 'catalog build flag required');
  await page.route('**/api/events?window=1', (route) =>
    route.fulfill({
      json: {
        events: [
          {
            slug: 'event-12345678-1234-1234-1234-123456789abc',
            url: 'https://events.example.net/confirmed/',
            name: '<script>event</script>',
            start: '2027-01-20T10:00+09:00',
            category: 'meetup',
            format: 'online',
            support: 'yes',
            event_recheck_required: true,
          },
          {
            slug: 'event-12345678-1234-1234-1234-123456789abd',
            url: 'https://events.example.net/stale/',
            name: '確認が古いイベント',
            start: '2027-01-21T10:00+09:00',
            stale: true,
          },
          {
            slug: 'event-12345678-1234-1234-1234-123456789abe',
            url: 'javascript:alert(1)',
            name: 'unsafe URL',
          },
        ],
      },
    }),
  );
  await page.goto('/');
  const link = page.getByRole('link', { name: /<script>event<\/script>/ });
  const row = page.locator('.event-row').filter({ has: link });
  await expect(link).toHaveAttribute('href', 'https://events.example.net/confirmed/');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(row).toContainText('2027年1月20日');
  await expect(row).not.toContainText('10:00');
  await expect(row).toContainText('オンライン');
  await expect(row).toContainText('学生支援あり');
  await expect(row).toContainText('公式情報を再確認');
  await expect(row.getByRole('link', { name: '掲載情報' })).toHaveAttribute(
    'href',
    '/events/event-12345678-1234-1234-1234-123456789abc/',
  );
  const staleRow = page.locator('.event-row').filter({ hasText: '確認が古いイベント' });
  await expect(staleRow).toContainText('公式情報の確認から時間が経過');
  await expect(staleRow.getByRole('link', { name: '確認が古いイベント' })).toHaveAttribute(
    'href',
    'https://events.example.net/stale/',
  );
  await expect(page.locator('#latest-status')).toContainText(
    '公開中のイベントを2件表示しています。',
  );
  await expect(page.locator('#latest-events script')).toHaveCount(0);
  await expect(page.locator('#latest-events')).not.toContainText('unsafe URL');
  await expect(page.locator('#latest-events a[href^="javascript:"]')).toHaveCount(0);
});

test('shared event empty and failed states remain explicit', async ({ page }) => {
  test.skip(process.env.PUBLIC_CATALOG_ENABLED !== 'true', 'catalog build flag required');
  await page.route('**/api/events?window=1', (route) => route.fulfill({ json: { events: [] } }));
  await page.goto('/');
  await expect(page.locator('#latest-status')).toContainText(
    '公開済みの共有イベントはまだありません',
  );
  await page.unroute('**/api/events?window=1');
  await page.route('**/api/events?window=1', (route) => route.fulfill({ status: 503 }));
  await page.reload();
  await expect(page.locator('#latest-status')).toContainText('イベントを取得できませんでした');
  await expect(page.getByRole('link', { name: 'すべてのイベントを見る' })).toHaveAttribute(
    'href',
    '/events/',
  );
});

test('the headline does not leave its ending alone on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/');
  expect(
    await page.evaluate(() => {
      const heading = document.querySelector('h1');
      const last = heading?.lastChild;
      if (!last || last.nodeType !== Node.TEXT_NODE || !last.textContent) return false;
      const length = last.textContent.length;
      const before = document.createRange();
      before.setStart(last, length - 3);
      before.setEnd(last, length - 2);
      const ending = document.createRange();
      ending.setStart(last, length - 2);
      ending.setEnd(last, length);
      return before.getBoundingClientRect().top === ending.getBoundingClientRect().top;
    }),
  ).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('built site never shows unapproved sample events, even with the old preview flag', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.locator('.provisional-item')).toHaveCount(0);
  await expect(page.getByText('手動で確認した仮掲載です', { exact: false })).toHaveCount(0);
});
