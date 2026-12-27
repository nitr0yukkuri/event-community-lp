import { test, expect } from '@playwright/test';
import { editorPage } from '../../scripts/editor-page.mjs';

for (const width of [375, 1280])
  test(`failed candidate requires explicit review (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      url = 'https://connpass.com/event/123456/';
    const slug = 'event-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      commands: any[] = [];
    const draft = {
      name: '手入力イベント',
      url,
      start: '2027-01-20T10:00+09:00',
      end: null,
      category: 'meetup',
      format: 'online',
      event_status: 'scheduled',
      location: null,
      organizer: null,
      venue_name: null,
      address_region: null,
      address_country: null,
      description: null,
      tags: ['go', 'rust'],
      audiences: ['student'],
      registration: 'unknown',
      deadline: null,
      fee: null,
      fee_kind: 'unknown',
      networking: 'unknown',
      support: 'unknown',
      support_url: null,
      support_deadline: null,
      support_details: null,
      source_checked_at: '2026-12-13T12:00+09:00',
      public_access: 'unknown',
      technical_relevance: 'unknown',
      listing_permission: 'unknown',
    };
    await page.route('http://127.0.0.1:4325/**', async (route) => {
      if (route.request().method() === 'GET')
        return route.fulfill({ contentType: 'text/html', body: editorPage('nonce', 'csrf') });
      const a = route.request().postDataJSON();
      commands.push(a);
      const result =
        a.action === 'failedCandidates'
          ? [
              {
                id,
                version: 3,
                canonical_url: url,
                error_code: 'unsupported',
                updated_at: '2026-12-13T00:00:00Z',
                expires_at: '2026-12-20T00:00:00Z',
              },
            ]
          : a.action === 'promoteManual'
            ? { slug, replayed: false }
            : a.action === 'preview'
              ? {
                  slug,
                  version: 1,
                  state: 'REVIEW',
                  event: draft,
                  requiredEvidence: ['name', 'url'],
                }
              : null;
      return route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, result }),
      });
    });
    page.on('dialog', (d) => d.accept());
    await page.goto('http://127.0.0.1:4325/');
    const failedButton = page.getByRole('button', { name: '自動取得できない候補' });
    await failedButton.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#rows')).toContainText('自動取得の対象外');
    await page.getByRole('button', { name: '手動で確認' }).click();
    await expect(page.getByRole('link', { name: '公式ページを開く' })).toHaveAttribute('href', url);
    await expect(page.locator('[data-candidate-field="name"]')).toHaveValue('');
    await expect(page.locator('[data-candidate-field="source_checked_at"]')).toHaveValue('');
    await page.locator('[data-candidate-field="name"]').fill(draft.name);
    await page.locator('[data-candidate-field="start"]').fill(draft.start);
    await page.locator('[data-candidate-field="category"]').selectOption('meetup');
    await page.locator('[data-candidate-field="format"]').selectOption('online');
    await page.locator('[data-candidate-field="event_status"]').selectOption('scheduled');
    await expect(page.locator('#candidate-form [data-candidate-array]:checked')).toHaveCount(0);
    await page
      .locator('#candidate-form details')
      .filter({ hasText: '技術分野' })
      .locator('summary')
      .click();
    const go = page.locator('#candidate-form [data-candidate-array="tags"][value="go"]');
    await go.focus();
    await page.keyboard.press('Space');
    await expect(go).toBeChecked();
    await page.locator('#candidate-form [data-candidate-array="tags"][value="rust"]').check();
    await page
      .locator('#candidate-form details')
      .filter({ hasText: '参加対象' })
      .locator('summary')
      .click();
    await page
      .locator('#candidate-form [data-candidate-array="audiences"][value="student"]')
      .check();
    await page.getByRole('button', { name: '登録案を準備' }).click();
    await expect(page.locator('#status')).toContainText('入力してください');
    await page.locator('[data-candidate-field="source_checked_at"]').fill(draft.source_checked_at);
    await page.getByRole('button', { name: '登録案を準備' }).click();
    const prepared = JSON.parse(await page.locator('#command').inputValue());
    expect(prepared).toMatchObject({
      action: 'promoteManual',
      id,
      version: 3,
      event: { name: draft.name, url },
    });
    expect(prepared.event.tags).toEqual(['go', 'rust']);
    expect(prepared.event.audiences).toEqual(['student']);
    expect(prepared.event.listing_permission).toBeUndefined();
    expect(prepared.event.technical_relevance).toBeUndefined();
    expect(prepared.operationId).toBeUndefined();
    expect(commands.map((x) => x.action)).toEqual(['failedCandidates']);
    await page.getByRole('button', { name: '実行', exact: true }).click();
    await expect(page.locator('#status')).toContainText('承認待ちの下書き');
    await expect(page.locator('#slug')).toHaveValue(slug);
    expect(commands.at(-1).action).toBe('promoteManual');
    expect(commands.at(-1).operationId).toBeTruthy();
    await page.getByRole('button', { name: 'プレビュー', exact: true }).click();
    await expect(page.locator('[data-field="listing_permission"]')).toHaveValue('unknown');
    await expect(page.locator('[data-field="technical_relevance"]')).toHaveValue('unknown');
    await expect(page.locator('[data-field="source_checked_at"]')).toHaveValue('');
    await page.locator('[data-field="listing_permission"]').selectOption('yes');
    await page.locator('[data-field="technical_relevance"]').selectOption('yes');
    await page.locator('[data-field="public_access"]').selectOption('yes');
    await page.locator('[data-field="address_country"]').fill('JP');
    await page
      .locator('#fields details')
      .filter({ hasText: '技術分野' })
      .locator('summary')
      .click();
    await page.locator('#fields [data-field-array="tags"][value="php"]').check();
    await page.getByRole('button', { name: '編集を準備' }).click();
    await expect(page.locator('#status')).toContainText('確認した日時');
    await page.locator('[data-field="source_checked_at"]').fill('2026-12-13T13:00+09:00');
    await page.getByRole('button', { name: '編集を準備' }).click();
    const edit = JSON.parse(await page.locator('#command').inputValue());
    expect(edit).toMatchObject({
      action: 'edit',
      slug,
      version: 1,
      event: {
        listing_permission: 'yes',
        technical_relevance: 'yes',
        public_access: 'yes',
        address_country: 'JP',
        source_checked_at: '2026-12-13T13:00+09:00',
      },
    });
    expect(edit.event).toEqual({
      listing_permission: 'yes',
      technical_relevance: 'yes',
      public_access: 'yes',
      address_country: 'JP',
      tags: ['go', 'rust', 'php'],
      source_checked_at: '2026-12-13T13:00+09:00',
    });
    expect(commands.map((x) => x.action)).toEqual(['failedCandidates', 'promoteManual', 'preview']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  });
