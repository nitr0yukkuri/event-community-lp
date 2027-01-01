import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { listPage, naturalSearchPage } from '../../shared/site/catalog-web.mjs';

test('AI search completion explicitly adopts candidates and asks about undefined geography', async ({
  browser,
}) => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 390, height: 844 },
  });
  try {
    const page = await context.newPage();
    let calls = 0;
    const env = {
      EVENTS_DB: { prepare: () => ({ bind: () => ({ all: async () => ({ results: [] }) }) }) },
      CATALOG_ENABLED: 'true',
      NATURAL_SEARCH_ENABLED: 'true',
      PUBLIC_SITE_URL: 'https://community.example.net/',
      PUBLIC_INDEXABLE: 'false',
      PUBLIC_DISCORD_INVITE_CODE: 'test-code',
      LLM_COMPLETION_ENABLED: 'true',
      LLM_INTENT_ENABLED: 'true',
      ACK_LLM_COMPLETION_PRIVACY: 'true',
      LLM_COMPLETION_DAILY_LIMIT: '2',
      LLM_RATE_LIMIT: { limit: async () => ({ success: true }) },
      LLM_COMPLETION_BUDGET_DB: {
        prepare: () => ({ bind: () => ({ first: async () => ({ calls: 1 }) }) }),
      },
      AI: {
        run: async () => {
          calls++;
          return {
            response: {
              proposals: [{ field: 'category', value: 'meetup', evidence: 'ミートアップ' }],
              question: 'none',
            },
          };
        },
      },
    };
    await page.route('https://community.example.net/**', async (route) => {
      const r = route.request(),
        url = new URL(r.url());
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
    await page
      .getByRole('textbox', { name: '探したいイベント' })
      .fill('関西でインフラのミートアップ');
    await expect(page.getByRole('checkbox', { name: /AI補完も利用する/ })).not.toBeChecked();
    await page.getByRole('checkbox', { name: /AI補完も利用する/ }).check();
    await page.getByRole('button', { name: '条件を確認する' }).click();
    await expect(page.getByRole('heading', { name: 'AIの補完候補（未確定）' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'AI候補を採用して検索する' })).toBeVisible();
    await expect(page.getByText('「ミートアップ」から')).toBeVisible();
    expect(calls).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    if (process.env.COMPLETION_DEMO_DIR)
      await page.screenshot({
        path: join(process.env.COMPLETION_DEMO_DIR, 'ai-completion-candidate.png'),
        fullPage: true,
      });
    await page.getByRole('link', { name: 'AI候補を採用して検索する' }).click();
    await expect(page).toHaveURL(/region=kansai/);
    await expect(page).toHaveURL(/topic=infrastructure/);
    await expect(page).toHaveURL(/category=meetup/);
    await expect(page).not.toHaveURL(/query=/);
    await page.getByRole('textbox', { name: '探したいイベント' }).fill('行きやすいイベント');
    await page.getByRole('checkbox', { name: /AI補完も利用する/ }).check();
    await page.getByRole('button', { name: '条件を確認する' }).click();
    await expect(page.getByText(/希望の地域・都道府県を指定してください/)).toBeVisible();
    await expect(page.getByRole('link', { name: 'AI候補を採用して検索する' })).toHaveCount(0);
    expect(calls).toBe(1);
    if (process.env.COMPLETION_DEMO_DIR)
      await page.screenshot({
        path: join(process.env.COMPLETION_DEMO_DIR, 'ai-completion-clarify.png'),
        fullPage: true,
      });
    for (const area of ['京阪神', '中京', '首都圏']) {
      await page.getByRole('textbox', { name: '探したいイベント' }).fill(area + 'のもくもく会');
      await page.getByRole('checkbox', { name: /AI補完も利用する/ }).check();
      await page.getByRole('button', { name: '条件を確認する' }).click();
      await expect(page.getByText(/希望の地域・都道府県を指定してください/)).toBeVisible();
      await expect(page.getByRole('link', { name: 'AI候補を採用して検索する' })).toHaveCount(0);
      expect(calls).toBe(1);
    }
    await page.getByRole('textbox', { name: '探したいイベント' }).fill('関西でインフラの勉強会');
    await page.getByRole('button', { name: '条件を確認する' }).click();
    await expect(page.getByRole('link', { name: 'この条件で検索する' })).toBeVisible();
    expect(calls).toBe(1);
  } finally {
    await context.close();
  }
});
