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
    const openFilters = async () => {
      const disclosure = page.locator('.catalog-filter-disclosure');
      if (await disclosure.count()) await disclosure.locator('summary').click();
    };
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
    await openFilters();
    await expect(page.locator('#region')).toHaveValue('kansai');
    await expect(page.locator('#topic')).toHaveValue('infrastructure');
    await page.locator('#topic').selectOption('security');
    await page.getByRole('button', { name: '検索', exact: true }).click();
    await expect(page).toHaveURL(/topic=security/);
    await expect(page).toHaveURL(/region=kansai/);
    await openFilters();
    // Keep the natural search's country scope visible and editable. The form
    // preserves invalid input on 400 and lets the user choose how to fix it.
    await expect(page.locator('#country')).toHaveValue('JP');
    await page.locator('#region').selectOption('overseas');
    const conflict = page.waitForResponse(
      (r) => r.url().includes('/events/?') && r.status() === 400,
    );
    await page.getByRole('button', { name: '検索', exact: true }).click();
    await conflict;
    await expect(page.getByRole('alert')).toContainText('海外と日本');
    await expect(page.locator('#country')).toHaveValue('JP');
    await expect(page.locator('#topic')).toHaveValue('security');
    await expect(page.locator('#region')).toHaveValue('overseas');
    await page.locator('#country').selectOption('');
    await page.getByRole('button', { name: '検索', exact: true }).click();
    await expect(page).toHaveURL(/region=overseas/);
    await openFilters();
    await expect(page.locator('#country')).toHaveValue('');
    await expect(page.getByRole('alert')).toHaveCount(0);
    await page.locator('#region').selectOption('kansai');
    await page.locator('#format').selectOption('online');
    const incompatible = page.waitForResponse(
      (r) => r.url().includes('/events/?') && r.status() === 400,
    );
    await page.getByRole('button', { name: '検索', exact: true }).click();
    await incompatible;
    await expect(page.getByRole('alert')).toContainText('オンライン専用と現地開催');
    await expect(page.locator('#region')).toHaveValue('kansai');
    await expect(page.locator('#format')).toHaveValue('online');
    await expect(page.locator('#topic')).toHaveValue('security');
    await page.locator('#region').selectOption('');
    await page.getByRole('button', { name: '検索', exact: true }).click();
    await expect(page).toHaveURL(/format=online/);
    await expect(page.getByRole('alert')).toHaveCount(0);
  } finally {
    await context.close();
  }
});
