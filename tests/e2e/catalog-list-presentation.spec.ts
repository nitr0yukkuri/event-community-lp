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
            name: [
              '関西クラウド技術カンファレンス（デモ）',
              '学生プロダクト開発ハッカソン（デモ）',
              'Goと分散システムの勉強会（デモ）',
            ][i],
            url: 'https://events.example.net/event-' + i,
            start: date(14 + i),
            deadline: date(i + 1),
            format: i === 0 ? 'offline' : i === 1 ? 'hybrid' : 'online',
            ...(i === 0
              ? { location: '大阪・梅田', address_region: '大阪府', address_country: 'JP' }
              : i === 1
                ? { location: '京都市', address_region: '京都府', address_country: 'JP' }
                : {}),
            category,
            organizer: ['架空の関西技術コミュニティ', '架空の学生開発部', '架空のGo勉強会'][i],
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
          headers: Object.fromEntries(response.headers),
        });
      });
      const response = await page.goto('https://community.example.net/events/');
      expect(response?.headers()['content-security-policy']).toContain("img-src 'self'");
      const search = page.locator('.catalog-search-line');
      expect(await search.evaluate((el) => getComputedStyle(el, '::before').borderTopStyle)).toBe(
        'solid',
      );
      expect(await search.evaluate((el) => getComputedStyle(el, '::before').backgroundImage)).toBe(
        'none',
      );
      const cards = page.locator('.event-list .event-row');
      await expect(cards).toHaveCount(3);
      await expect(
        page.getByRole('heading', { name: '公開イベント（このページに3件）' }),
      ).toHaveCount(1);
      await expect(page.locator('.catalog-stats')).toHaveCount(0);
      await expect(cards.first().getByText('大阪府', { exact: true })).toBeVisible();
      await expect(cards.nth(1).getByText('ハイブリッド', { exact: true })).toBeVisible();
      await expect(cards.last().getByText('オンライン', { exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: '検索条件を確認' })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      // Use a dedicated synthetic-only filename for the narrow CI artifact upload.
      const screenshot = testInfo.outputPath(`synthetic-catalog-${width}.png`);
      await page.screenshot({ path: screenshot });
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
      if (width < 680) {
        await expect(mobileNav).toBeVisible();
        expect(navBox!.y + navBox!.height).toBeCloseTo(height, 1);
        await expect(mobileNav.getByRole('link', { name: '運営情報' })).toHaveAttribute(
          'href',
          '/about/',
        );
        await expect(page.locator('.catalog-about')).toBeHidden();
        await expect(page.locator('footer > a[href="/about/"]')).toBeHidden();
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        const endNav = await mobileNav.boundingBox();
        const footer = await page.locator('footer').boundingBox();
        expect(endNav!.y + endNav!.height).toBeCloseTo(height, 1);
        expect(footer!.y + footer!.height).toBeLessThanOrEqual(endNav!.y + 1);
        const bottomScreenshot = testInfo.outputPath('synthetic-catalog-375-bottom.png');
        await page.screenshot({ path: bottomScreenshot });
        await testInfo.attach('catalog-375-bottom', {
          path: bottomScreenshot,
          contentType: 'image/png',
        });
        await page.evaluate(() => window.scrollTo(0, 0));
      }
      expect(dateBox && titleBox).toBeTruthy();
      expect(boxes[0]!.y).toBeLessThan(visibleBottom - 60);
      expect(dateBox!.y + dateBox!.height).toBeLessThan(visibleBottom);
      expect(titleBox!.y + titleBox!.height).toBeLessThan(visibleBottom);
      expect(boxes[1]!.y).toBeGreaterThan(boxes[0]!.y);
      expect(boxes[1]!.x).toBeCloseTo(boxes[0]!.x, 1);
      const firstCard = page.locator('.event-list .event-card').first();
      expect(await firstCard.evaluate((card) => getComputedStyle(card).borderRadius)).toBe('0px');
      await expect(cards.first()).toHaveAttribute('href', '/events/' + rows[0].slug + '/');
      await expect(page.locator('.event-list img')).toHaveCount(0);
      expect(outsiders).toEqual([]);
      const details = page.locator('.catalog-filter-disclosure');
      await expect(details).not.toHaveAttribute('open', '');
      await details.locator('summary').click();
      await expect(details.locator('#query')).toBeVisible();
      await details.locator('#sort').selectOption('new');
      await details.getByRole('button', { name: '絞り込みを適用' }).click();
      await expect(page).toHaveURL(/sort=new/);
      await details.locator('summary').click();
      await details.locator('#deadline').selectOption('future');
      await details.getByRole('button', { name: '絞り込みを適用' }).click();
      await expect(page).toHaveURL(/sort=new/);
      await expect(page).toHaveURL(/deadline=future/);
      await details.locator('summary').click();
      await page.getByRole('button', { name: /関西でインフラの勉強会/ }).click();
      await expect(page.getByRole('link', { name: 'この条件で検索する' })).toBeVisible();
      await expect(page).toHaveURL(/\/events\/ai\/$/);
    } finally {
      await context.close();
    }
  });
}
