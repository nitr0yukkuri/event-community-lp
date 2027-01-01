import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { listPage } from '../../shared/site/catalog-web.mjs';

test('support filters work without JavaScript on a narrow screen', async ({ browser }) => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 375, height: 812 },
  });
  try {
    const page = await context.newPage();
    const db = { prepare: () => ({ bind: () => ({ all: async () => ({ results: [] }) }) }) };
    const env = {
      EVENTS_DB: db,
      CATALOG_ENABLED: 'true',
      PUBLIC_SITE_URL: 'https://community.example.net/',
      PUBLIC_INDEXABLE: 'false',
      PUBLIC_DISCORD_INVITE_CODE: 'test-code',
    };
    await page.route('https://community.example.net/**', async (route) => {
      const url = route.request().url();
      if (new URL(url).pathname === '/catalog.css')
        return route.fulfill({
          contentType: 'text/css',
          body: readFileSync('public/catalog.css', 'utf8'),
        });
      const response = await listPage(new Request(url), env);
      return route.fulfill({
        status: response.status,
        contentType: 'text/html',
        body: await response.text(),
      });
    });
    await page.goto('https://community.example.net/events/');
    const details = page.locator('.catalog-filter-disclosure');
    await expect(details).not.toHaveAttribute('open', '');
    const disclosure = details.locator('summary');
    await disclosure.focus();
    await expect(disclosure).toBeFocused();
    await page.keyboard.press('Space');
    await expect(details).toHaveAttribute('open', '');
    const stay = page.getByRole('checkbox', { name: '宿泊費支援あり（学生向け）', exact: true }),
      travel = page.getByRole('checkbox', { name: '交通費支援あり（学生向け）', exact: true });
    await expect(stay).toBeVisible();
    await expect(travel).toBeVisible();
    expect((await stay.locator('..').boundingBox())?.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      375,
    );
    await stay.focus();
    await expect(stay).toBeFocused();
    await page.keyboard.press('Space');
    await expect(stay).toBeChecked();
    await travel.focus();
    await expect(travel).toBeFocused();
    await page.keyboard.press('Space');
    await expect(travel).toBeChecked();
    await page.getByRole('button', { name: '絞り込みを適用' }).click();
    await expect(page).toHaveURL(/lodgingSupport=true/);
    await expect(page).toHaveURL(/travelSupport=true/);
    await disclosure.click();
    await expect(stay).toBeChecked();
    await expect(travel).toBeChecked();
    await stay.uncheck();
    await page.getByRole('button', { name: '絞り込みを適用' }).click();
    await expect(page).not.toHaveURL(/lodgingSupport/);
    await expect(page).toHaveURL(/travelSupport=true/);
  } finally {
    await context.close();
  }
});
