import { test, expect } from '@playwright/test';
import { editorPage } from '../../scripts/editor-page.mjs';
import { processOne } from '../../shared/discovery/extract.mjs';

async function actualCandidate(currency: string | undefined) {
  const url = 'https://events.example.net/a';
  const data = {
    '@type': 'Event',
    name: '<img src=x onerror=alert(1)>',
    startDate: '2027-01-20T10:00:00+09:00',
    location: { name: '東京' },
    offers: { price: 2500, ...(currency ? { priceCurrency: currency } : {}) },
  };
  let extracted: any;
  const service = {
    claim: async () => ({ canonical_url: url }),
    reserveHost: async () => true,
    complete: async (_job: any, result: any) => {
      extracted = result;
      return true;
    },
    fail: async () => true,
  };
  const outcome = await processOne(service, {
    policy: JSON.stringify([{ origin: 'https://events.example.net', pathPrefix: '/a' }]),
    request: async () =>
      new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } }),
  });
  expect(outcome.status).toBe('review');
  return {
    id: 'candidate-1',
    version: 3,
    canonical_url: url,
    result_json: JSON.stringify(extracted),
    items_json: JSON.stringify([{ index: 0, state: 'REVIEW' }]),
  };
}

test('actual extraction fills a review draft without claiming approval or permission', async ({
  page,
}) => {
  const candidate = await actualCandidate('JPY');
  let commands = 0;
  await page.setViewportSize({ width: 375, height: 812 });
  await page.route('http://editor.test/**', async (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({ contentType: 'text/html', body: editorPage('nonce', 'csrf') });
    commands++;
    return route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, result: [candidate] }),
    });
  });
  await page.goto('http://editor.test/');
  await page.getByRole('button', { name: '新規候補' }).click();
  await expect(page.locator('#rows')).toContainText('<img src=x onerror=alert(1)>');
  await expect(page.locator('#rows img')).toHaveCount(0);
  await page.getByRole('button', { name: '候補を確認' }).click();
  await expect(page.getByRole('link', { name: '公式ページを開く' })).toHaveAttribute(
    'href',
    candidate.canonical_url,
  );
  await expect(page.locator('[data-candidate-field="name"]')).toHaveValue(
    '<img src=x onerror=alert(1)>',
  );
  await expect(page.locator('[data-candidate-field="start"]')).toHaveValue(
    '2027-01-20T10:00:00+09:00',
  );
  await expect(page.locator('[data-candidate-field="location"]')).toHaveValue('東京');
  await expect(page.locator('[data-candidate-field="fee"]')).toHaveValue('2500 JPY');
  await expect(page.locator('[data-candidate-field="source_checked_at"]')).toHaveValue('');
  await page.getByRole('button', { name: '登録案を準備' }).click();
  await expect(page.locator('#status')).toContainText('入力してください');
  await page.locator('[data-candidate-field="category"]').selectOption('meetup');
  await page.locator('[data-candidate-field="format"]').selectOption('offline');
  await page.locator('[data-candidate-field="event_status"]').selectOption('scheduled');
  await page
    .locator('[data-candidate-field="source_checked_at"]')
    .fill('2026-12-13T12:00:00+09:00');
  await page.getByRole('button', { name: '登録案を準備' }).click();
  const command = JSON.parse(await page.locator('#command').inputValue());
  expect(command).toMatchObject({
    action: 'promote',
    id: 'candidate-1',
    version: 3,
    itemIndex: 0,
    event: {
      url: candidate.canonical_url,
      name: '<img src=x onerror=alert(1)>',
      start: '2027-01-20T10:00:00+09:00',
      fee: '2500 JPY',
    },
  });
  expect(command.event.listing_permission).toBeUndefined();
  expect(command.event.technical_relevance).toBeUndefined();
  expect(command.operationId).toBeUndefined();
  expect(commands).toBe(1);
});

test('price without currency is not copied as a confirmed fee', async ({ page }) => {
  const candidate = await actualCandidate(undefined);
  await page.route('http://editor.test/**', async (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ contentType: 'text/html', body: editorPage('nonce', 'csrf') })
      : route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, result: [candidate] }),
        }),
  );
  await page.goto('http://editor.test/');
  await page.getByRole('button', { name: '新規候補' }).click();
  await page.getByRole('button', { name: '候補を確認' }).click();
  await expect(page.locator('[data-candidate-field="fee"]')).toHaveValue('');
  await expect(page.locator('#candidate-form')).toContainText('通貨は未確認');
});

test('operator can inspect reserved occurrences before preparing a promotion', async ({ page }) => {
  const candidate = await actualCandidate('JPY');
  const commands: any[] = [];
  await page.route('http://editor.test/**', async (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({ contentType: 'text/html', body: editorPage('nonce', 'csrf') });
    const command = route.request().postDataJSON();
    commands.push(command);
    return route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        result:
          command.action === 'identityMatches'
            ? {
                requested_start_at: '2027-01-21T01:00:00.000Z',
                truncated: false,
                matches: [
                  {
                    slug: 'event-fixture',
                    state: 'UNPUBLISHED',
                    match: 'same_url',
                    reserved_start_at: '2027-01-20T01:00:00.000Z',
                    head_version: 1,
                    head_start_at: '2027-01-20T01:00:00.000Z',
                    published_version: null,
                    published_start_at: null,
                  },
                ],
              }
            : [candidate],
      }),
    });
  });
  await page.goto('http://editor.test/');
  await page.getByRole('button', { name: '新規候補' }).click();
  await page.getByRole('button', { name: '候補を確認' }).click();
  await page.locator('[data-candidate-field="start"]').fill('2027-01-21T10:00:00+09:00');
  await page.getByRole('button', { name: '同じ公式URLの登録済み開催回を確認' }).click();
  await expect(page.locator('#result')).toContainText('UNPUBLISHED');
  await expect(page.locator('#status')).toContainText('自動統合・変更は行っていません');
  expect(commands).toEqual([
    { action: 'candidates' },
    { action: 'identityMatches', url: candidate.canonical_url, start: '2027-01-21T10:00:00+09:00' },
  ]);
  // The read does not generate an operation ID or prepare/execute a mutation.
  expect(JSON.parse(await page.locator('#command').inputValue())).toEqual({ action: 'stats' });
});

test('occurrence grant prepares exact status without sending a mutation', async ({ page }) => {
  const slug = 'event-00000000-0000-0000-0000-000000000001',
    published_at = '2027-01-01T00:00:00.000Z';
  const commands: any[] = [];
  let action = 'grant',
    seq = 6,
    head_version = 3;
  await page.route('http://editor.test/**', async (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({ contentType: 'text/html', body: editorPage('nonce', 'csrf') });
    const command = route.request().postDataJSON();
    commands.push(command);
    return route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        result: {
          slug,
          published_at,
          published_version: 2,
          head_version,
          sequence: seq,
          action,
          visible: false,
        },
      }),
    });
  });
  await page.goto('http://editor.test/');
  await page.locator('#slug').fill(slug);
  await page.getByRole('button', { name: '開催回の公開許可を準備', exact: true }).click();
  expect(commands).toHaveLength(0);
  await page.getByRole('button', { name: '開催回の公開状態を確認' }).click();
  await expect(page.locator('#result')).toContainText('"head_version": 3');
  await page.getByRole('button', { name: '開催回の公開許可を準備', exact: true }).click();
  await expect(page.locator('#status')).toContainText('承認済み版・撤回状態を確認してください');
  expect(JSON.parse(await page.locator('#command').inputValue())).toEqual({ action: 'stats' });
  expect(commands).toHaveLength(1);
  head_version = 2;
  await page.getByRole('button', { name: '開催回の公開状態を確認' }).click();
  await expect(page.locator('#result')).toContainText('"head_version": 2');
  await page.getByRole('button', { name: '開催回の公開許可を準備', exact: true }).click();
  expect(JSON.parse(await page.locator('#command').inputValue())).toEqual({
    action: 'grantOccurrence',
    slug,
    version: 2,
    publishedAt: published_at,
    priorSequence: 6,
  });
  expect(commands).toHaveLength(2);
  action = 'revoke';
  seq = 7;
  await page.getByRole('button', { name: '開催回の公開状態を確認' }).click();
  await expect(page.locator('#result')).toContainText('"sequence": 7');
  await page.getByRole('button', { name: '撤回後の再公開許可を準備' }).click();
  expect(JSON.parse(await page.locator('#command').inputValue())).toEqual({
    action: 'regrantOccurrence',
    slug,
    version: 2,
    publishedAt: published_at,
    priorSequence: 7,
  });
  await page.getByRole('button', { name: '開催回の公開撤回を準備' }).click();
  expect(JSON.parse(await page.locator('#command').inputValue())).toEqual({
    action: 'revokeOccurrence',
    slug,
  });
  expect(commands).toEqual([
    { action: 'occurrenceStatus', slug },
    { action: 'occurrenceStatus', slug },
    { action: 'occurrenceStatus', slug },
  ]);
});

test('independent official registration and grant use separately entered evidence, no automatic mutations', async ({
  page,
}) => {
  const commands: any[] = [];
  const slug = 'event-00000000-0000-0000-0000-000000000001',
    proofId = 'independent-fixture';
  await page.route('http://editor.test/**', async (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({ contentType: 'text/html', body: editorPage('nonce', 'csrf') });
    commands.push(route.request().postDataJSON());
    return route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        result: {
          slug,
          head_version: 1,
          published_version: 1,
          published_at: '2027-01-01T00:00:00.000Z',
          sequence: 0,
          action: null,
          independent_proof_id: proofId,
          valid_independent_proof_id: proofId,
          visible: false,
        },
      }),
    });
  });
  await page.goto('http://editor.test/');
  await page.locator('#independent-policy').fill('fixture-policy');
  await page.locator('#independent-event').fill(JSON.stringify({ name: 'Independent fixture' }));
  await page.getByRole('button', { name: '独立公式情報の登録を準備' }).click();
  await expect(page.locator('#status')).toContainText('独立した取得');
  expect(commands).toHaveLength(0);
  for (const key of [
    'independentlyDiscovered',
    'officialFactsOnly',
    'termsReviewed',
    'noPersonalData',
  ])
    await page.locator('#independent-' + key).check();
  await page.getByRole('button', { name: '独立公式情報の登録を準備' }).click();
  expect(JSON.parse(await page.locator('#command').inputValue())).toEqual({
    action: 'addIndependentOfficial',
    policyId: 'fixture-policy',
    event: { name: 'Independent fixture' },
    attest: {
      independentlyDiscovered: true,
      officialFactsOnly: true,
      termsReviewed: true,
      noPersonalData: true,
    },
  });
  expect(commands).toHaveLength(0);
  await page.locator('#slug').fill(slug);
  await page.getByRole('button', { name: '開催回の公開状態を確認' }).click();
  await expect(page.locator('#result')).toContainText(proofId);
  await page.getByRole('button', { name: '開催回の公開許可を準備', exact: true }).click();
  await expect(page.locator('#status')).toContainText('承認済み版');
  await page.getByRole('button', { name: '独立公式情報の公開許可を準備' }).click();
  expect(JSON.parse(await page.locator('#command').inputValue())).toEqual({
    action: 'grantIndependentOfficial',
    slug,
    version: 1,
    publishedAt: '2027-01-01T00:00:00.000Z',
    priorSequence: 0,
    proofId,
  });
  expect(commands).toEqual([{ action: 'occurrenceStatus', slug }]);
});
