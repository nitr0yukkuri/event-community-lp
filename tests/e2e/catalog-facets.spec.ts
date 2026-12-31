import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { listPage, naturalSearchPage } from '../../shared/site/catalog-web.mjs';

test('natural search takes priority, previews rule-derived facets, and keeps manual filters accessible', async ({
  browser,
}) => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 375, height: 812 },
  });
  try {
    const page = await context.newPage();
    const env = {
      EVENTS_DB: { prepare: () => ({ bind: () => ({ all: async () => ({ results: [] }) }) }) },
      CATALOG_ENABLED: 'true',
      NATURAL_SEARCH_ENABLED: 'true',
      PUBLIC_SITE_URL: 'https://community.example.net/',
      PUBLIC_INDEXABLE: 'false',
      PUBLIC_DISCORD_INVITE_CODE: 'test-code',
    };
    await page.route('https://community.example.net/**', async (route) => {
      const r = route.request();
      const url = new URL(r.url());
      if (['/catalog.css', '/mobile-tabs.css'].includes(url.pathname))
        return route.fulfill({
          contentType: 'text/css',
          body: readFileSync('public' + url.pathname, 'utf8'),
        });
      const request = new Request(url, {
        method: r.method(),
        headers: r.headers(),
        ...(r.postData() ? { body: r.postData()! } : {}),
      });
      const response =
        url.pathname === '/events/ai/'
          ? await naturalSearchPage(request, env)
          : await listPage(request, env);
      return route.fulfill({
        status: response.status,
        contentType: 'text/html',
        body: await response.text(),
      });
    });
    await page.goto('https://community.example.net/events/');
    const natural = page.getByRole('textbox', { name: '探したいイベント' });
    await expect(natural).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      375,
    );
    await natural.fill('関西でインフラの勉強会');
    await page.getByRole('button', { name: '条件を確認する' }).click();
    await expect(page.getByText('LLMは使用しません。', { exact: false })).toBeVisible();
    await page.getByRole('link', { name: 'この条件で検索する' }).click();
    await expect(page).toHaveURL(/region=kansai/);
    await expect(page).toHaveURL(/topic=infrastructure/);
    await expect(page.locator('#region')).toHaveValue('kansai');
    await expect(page.locator('#topic')).toHaveValue('infrastructure');
    await page.locator('#topic').selectOption('security');
    await page.getByRole('button', { name: '検索', exact: true }).click();
    await expect(page).toHaveURL(/topic=security/);
    await expect(page).toHaveURL(/region=kansai/);
  } finally {
    await context.close();
  }
});
