import { test, expect } from '@playwright/test';

test.skip(process.env.PUBLIC_CATALOG_ENABLED !== 'true', 'requires a catalog-enabled build');

test('published events are rendered as safe links', async ({ page }) => {
  await page.route('**/api/events?window=1', (route) =>
    route.fulfill({
      json: {
        events: [
          {
            slug: 'event-12345678-1234-1234-1234-123456789abc',
            name: '<script>event</script>',
            url: 'https://example.com/event',
            start: '2027-01-01',
            location: '大阪',
          },
        ],
      },
    }),
  );
  await page.goto('/');
  const titleLink = page.getByRole('link', { name: '<script>event</script>' });
  await expect(titleLink).toHaveAttribute('href', 'https://example.com/event');
  const detailsLink = page.getByRole('link', { name: '掲載情報' });
  await expect(detailsLink).toHaveAttribute(
    'href',
    '/events/event-12345678-1234-1234-1234-123456789abc/',
  );
  await expect(page.locator('#latest-events')).toContainText('2027年1月1日');
  await expect(page.locator('#latest-events')).toContainText('大阪');
  await expect(page.locator('#latest-events script')).toHaveCount(0);
});

test('an unavailable event API leaves a usable route to the catalog', async ({ page }) => {
  await page.route('**/api/events?window=1', (route) => route.fulfill({ status: 503, body: '' }));
  await page.goto('/');
  await expect(page.locator('#latest-status')).toContainText('取得できません');
  await expect(page.getByRole('link', { name: 'すべてのイベントを見る' })).toHaveAttribute(
    'href',
    '/events/',
  );
});

test('homepage uses one compact list request and displays at most three events', async ({
  page,
}) => {
  const apiRequests: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/api/events')) apiRequests.push(url.pathname + url.search);
  });
  const events = Array.from({ length: 5 }, (_, i) => ({
    slug: 'event-12345678-1234-1234-1234-123456789ab' + i,
    name: 'Synthetic compact event ' + i,
    url: 'https://example.com/event/' + i,
  }));
  await page.route('**/api/events?window=1', (route) =>
    route.fulfill({ json: { events, page: 1, window: 1, hasNext: true } }),
  );
  await page.goto('/');
  await expect(page.locator('#latest-events .event-row')).toHaveCount(3);
  await expect(page.locator('#latest-events')).toContainText('Synthetic compact event 2');
  await expect(page.locator('#latest-events')).not.toContainText('Synthetic compact event 3');
  expect(apiRequests).toEqual(['/api/events?window=1']);
});
