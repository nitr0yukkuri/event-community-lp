import { expect, test } from '@playwright/test';

test('enabled homepage has a keyboard-operable keyword search and honest mobile layout', async ({
  browser,
}) => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 320, height: 720 },
    reducedMotion: 'reduce',
  });
  try {
    const page = await context.newPage();
    await page.goto('/');
    const search = page.getByRole('searchbox', { name: 'キーワードで探す' });
    if (process.env.PUBLIC_CATALOG_ENABLED !== 'true') {
      await expect(search).toHaveCount(0);
      await expect(
        page.getByRole('heading', { name: 'Webでのイベント掲載は準備中です' }),
      ).toBeVisible();
      await expect(
        page.getByRole('link', { name: 'Discordに参加する', exact: true }),
      ).toBeVisible();
    } else {
      await expect(search).toBeVisible();
      const bounds = await search.boundingBox();
      expect(bounds && bounds.y + bounds.height).toBeLessThan(720);
      await expect(page.getByRole('link', { name: '関西' })).toHaveAttribute(
        'href',
        '/events/?region=kansai',
      );
      await expect(page.getByRole('link', { name: '学生支援' })).toHaveAttribute(
        'href',
        '/events/?support=yes',
      );
      await page.route('**/events/?q=*', (route) =>
        route.fulfill({ status: 200, body: '<h1>Keyword route</h1>', contentType: 'text/html' }),
      );
      await search.focus();
      await expect(search).toBeFocused();
      await search.fill('Go');
      await search.press('Enter');
      await expect(page).toHaveURL(/\/events\/\?q=Go$/);
      await page.goBack();
      await expect(search).toBeVisible();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
    expect(
      await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior),
    ).toBe('auto');
  } finally {
    await context.close();
  }
});
