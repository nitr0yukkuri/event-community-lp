import { test, expect } from '@playwright/test';
test('static source exposes search content and noindex by default', async ({ request }) => {
  const response = await request.get('/');
  expect(response.status()).toBe(200);
  const html = await response.text();
  expect(html).toContain('学生エンジニア向けテック系Discord｜イベント共有鯖');
  expect(html).toContain('学生スカラシップ');
  expect(html).toContain('name="robots" content="noindex, follow"');
  expect(html).toContain('og:site_name');
  expect(html).not.toContain('rel="canonical"');
});
test('about explains optional analytics and attribution; default build loads no analytics tag', async ({
  request,
}) => {
  // Fetch HTML, never load a third-party tag or make an analytics request.
  const response = await request.get('/about/');
  expect(response.status()).toBe(200);
  const html = await response.text();
  expect(html).toContain('GA4を有効にした場合');
  expect(html).toContain('Discord招待リンクのクリック');
  expect(html).toContain('公開イベント詳細ページの「公式サイトで詳細を確認」リンクのクリック');
  expect(html).toContain('クエリ・フラグメントを除く');
  expect(html).toContain('リンク先のホスト名');
  expect(html).toContain('リンク先URL全体は含めません');
  expect(html).toContain('クリック回数は申し込みや参加人数を示すものではありません');
  expect(html).toContain('有効なIDと運営者の設定確認');
  expect(html).toContain('閲覧者個人の同意取得を意味しません');
  expect(html).toContain('公式リンクの送客元情報');
  expect(html).toContain('utm_source=techsaba');
  expect(html).toContain('既定では追加しません');
  expect(html).toContain('公式ページへの直接リンク');
  expect(html).toContain('主催者側の申込・参加データを取得するわけではありません');
  expect(html).not.toContain('data-ga4-id=');
  expect(html).not.toContain('data-cf-token=');
  expect(html).not.toContain('src="/site-analytics.js"');
});
test('robots and sitemap are served with preview-safe defaults', async ({ request }) => {
  const robots = await request.get('/robots.txt');
  expect(robots.status()).toBe(200);
  expect(await robots.text()).toContain('Allow: /');
  const sitemap = await request.get('/sitemap.xml');
  expect(sitemap.status()).toBe(200);
  expect(await sitemap.text()).not.toContain('<loc>');
});
test('community homepage has two clear sections without developer content', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('次の技術イベントを、');
  await expect(page.getByRole('heading', { name: 'イベント情報' })).toBeVisible();
  await expect(page.locator('#faq,#renderer-label')).toHaveCount(0);
  await expect(page.locator('header a[href="/guides/"]')).toHaveCount(0);
});

test('editorial guides expose useful HTML without JavaScript and remain noindex in preview', async ({
  browser,
}) => {
  const c = await browser.newContext({ javaScriptEnabled: false });
  try {
    const p = await c.newPage();
    await p.goto('/guides/');
    await p.getByRole('link', { name: '学生向けハッカソンの探し方', exact: true }).click();
    await expect(p.getByRole('heading', { name: '応募要項で確認する7項目' })).toBeVisible();
    await expect(p.locator('meta[name=robots]')).toHaveAttribute('content', 'noindex, follow');
    await expect(p.getByRole('navigation', { name: 'パンくずリスト' })).toBeVisible();
  } finally {
    await c.close();
  }
});

test('homepage exposes its PWA manifest and registers the service worker', async ({ browser }) => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto('/');
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
      'href',
      '/manifest.webmanifest',
    );
    const manifest = await page.evaluate(async () => (await fetch('/manifest.webmanifest')).json());
    expect(manifest.display).toBe('standalone');
    await expect
      .poll(
        () =>
          page.evaluate(async () => {
            const registration = await navigator.serviceWorker.getRegistration('/');
            return registration?.active?.scriptURL ?? '';
          }),
        { timeout: 10000 },
      )
      .toContain('/sw.js');
    await expect
      .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
      .toBe(true);
  } finally {
    await context.close();
  }
});
