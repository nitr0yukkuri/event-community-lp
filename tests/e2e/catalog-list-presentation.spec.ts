import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { listPage, naturalSearchPage } from '../../shared/site/catalog-web.mjs';
import { validateEvent } from '../../shared/catalog/domain.mjs';

for (const width of [375, 1280]) {
  test(`populated event cards fit ${width}px and retain accessible links without JavaScript`, async ({
    browser,
  }, testInfo) => {
    const height = width < 680 ? 844 : 900;
    const context = await browser.newContext({
      javaScriptEnabled: false,
      viewport: { width, height },
    });
    try {
      const page = await context.newPage();
      const now = Date.now();
      const date = (days: number) =>
        new Date(now + days * 86400000).toISOString().replace(/\.\d+Z$/, 'Z');
      const rows = ['conference', 'hackathon', 'meetup'].map((category, i) => ({
        slug: 'event-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa' + i,
        payload: JSON.stringify(
          validateEvent({
            name: 'Synthetic ' + category + ' 長いイベント名も折り返して表示します',
            url: 'https://events.example.net/event-' + i,
            start: date(14 + i),
            deadline: date(i + 1),
            format: 'online',
            category,
            organizer: '架空の主催者',
            registration: 'open',
            source_checked_at: date(-1),
          }),
        ),
      }));
      const env = {
        EVENTS_DB: { prepare: () => ({ bind: () => ({ all: async () => ({ results: rows }) }) }) },
        CATALOG_ENABLED: 'true',
        NATURAL_SEARCH_ENABLED: 'true',
        PUBLIC_SITE_URL: 'https://community.example.net/',
        PUBLIC_DISCORD_INVITE_CODE: 'test-invite',
      };
      const outsiders: string[] = [];
      await page.route('**/*', async (route) => {
        const r = route.request();
        const url = new URL(r.url());
        if (url.hostname !== 'community.example.net') {
          outsiders.push(r.url());
          return route.abort();
        }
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
        if (!url.pathname.startsWith('/events/')) return route.fulfill({ status: 404 });
        const response =
          url.pathname === '/events/ai/'
            ? await naturalSearchPage(request, env)
            : await listPage(request, env);
        return route.fulfill({
          status: response.status,
          body: await response.text(),
          contentType: 'text/html',
        });
      });
      await page.goto('https://community.example.net/events/');
      const cards = page.locator('.event-list .event-row');
      await expect(cards).toHaveCount(3);
      await expect(page.getByText('このページに3件')).toBeVisible();
      await expect(
        page.getByText('うち一般募集期限が7日以内：3件', { exact: false }),
      ).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      // Use a dedicated synthetic-only filename for the narrow CI artifact upload.
      const screenshot = testInfo.outputPath(`synthetic-catalog-${width}.png`);
      await page.screenshot({ path: screenshot, fullPage: true });
      await testInfo.attach(`catalog-${width}`, { path: screenshot, contentType: 'image/png' });
      const boxes = await Promise.all([cards.nth(0).boundingBox(), cards.nth(1).boundingBox()]);
      expect(boxes.every(Boolean)).toBe(true);
      // The first useful card content (date and title) must be visible above the
      // fixed mobile navigation, not merely begin somewhere behind the tab bar.
      const dateBox = await cards.first().locator('.event-date').boundingBox();
      const titleBox = await cards.first().locator('h2').boundingBox();
      const mobileNav = page.locator('.mobile-tabbar');
      const navBox = width < 680 ? await mobileNav.boundingBox() : null;
      const visibleBottom = navBox?.y ?? height;
      expect(dateBox && titleBox).toBeTruthy();
      expect(boxes[0]!.y).toBeLessThan(visibleBottom - 60);
      expect(dateBox!.y + dateBox!.height).toBeLessThan(visibleBottom);
      expect(titleBox!.y + titleBox!.height).toBeLessThan(visibleBottom);
      if (width < 680) expect(boxes[1]!.y).toBeGreaterThan(boxes[0]!.y);
      else expect(boxes[1]!.x).toBeGreaterThan(boxes[0]!.x);
      await expect(cards.first()).toHaveAttribute('href', '/events/' + rows[0].slug + '/');
      await expect(page.locator('.event-list img')).toHaveCount(0);
      expect(outsiders).toEqual([]);
      const manual = page.locator('.manual-search-disclosure');
      await expect(manual).not.toHaveAttribute('open', '');
      await manual.locator(':scope > summary').click();
      await expect(manual.locator('#query')).toBeVisible();
      await manual.locator(':scope > summary').click();
      await expect(manual).not.toHaveAttribute('open', '');
      const details = page.locator('.list-order-details');
      await expect(details).not.toHaveAttribute('open', '');
      await details.locator('summary').click();
      await expect(details).toHaveAttribute('open', '');
      await page
        .getByRole('navigation', { name: '並び順' })
        .getByRole('link', { name: '新着順' })
        .click();
      await expect(page).toHaveURL(/sort=new/);
      await page
        .getByRole('navigation', { name: '一般募集期限' })
        .getByRole('link', { name: '期限前' })
        .click();
      await expect(page).toHaveURL(/sort=new/);
      await expect(page).toHaveURL(/deadline=future/);
      await page.getByRole('button', { name: /関西でインフラの勉強会/ }).click();
      await expect(page.getByRole('link', { name: 'この条件で検索する' })).toBeVisible();
      await expect(page).toHaveURL(/\/events\/ai\/$/);
    } finally {
      await context.close();
    }
  });
}
