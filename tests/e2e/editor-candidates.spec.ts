import {test, expect} from '@playwright/test';
import {editorPage} from '../../scripts/editor-page.mjs';

test('candidate form prepares a review draft without claiming approval or permission', async ({page}) => {
  const candidate = {id:'candidate-1',version:3,canonical_url:'https://events.example.net/a',result_json:JSON.stringify({candidates:[{name:'<img src=x onerror=alert(1)>',start:'2027-01-20T10:00:00+09:00',venue_name:'東京'}]}),items_json:JSON.stringify([{index:0,state:'REVIEW'}])};
  let commands = 0;
  await page.route('http://editor.test/**', async route => {
    if (route.request().method() === 'GET') return route.fulfill({contentType:'text/html',body:editorPage('nonce','csrf')});
    commands++;
    return route.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,result:[candidate]})});
  });
  await page.goto('http://editor.test/');
  await page.getByRole('button',{name:'新規候補'}).click();
  await page.getByRole('button',{name:'候補を確認'}).click();
  await expect(page.locator('#rows img')).toHaveCount(0);
  await expect(page.getByRole('link',{name:'公式ページを開く'})).toHaveAttribute('href',candidate.canonical_url);
  await page.getByRole('button',{name:'登録案を準備'}).click();
  await expect(page.locator('#status')).toContainText('入力してください');
  await page.locator('[data-candidate-field="category"]').selectOption('meetup');
  await page.locator('[data-candidate-field="format"]').selectOption('offline');
  await page.locator('[data-candidate-field="event_status"]').selectOption('scheduled');
  await page.locator('[data-candidate-field="source_checked_at"]').fill('2026-12-13T12:00:00+09:00');
  await page.getByRole('button',{name:'登録案を準備'}).click();
  const command=JSON.parse(await page.locator('#command').inputValue());
  expect(command).toMatchObject({action:'promote',id:'candidate-1',version:3,itemIndex:0,event:{url:candidate.canonical_url}});
  expect(command.event.listing_permission).toBeUndefined();
  expect(command.event.technical_relevance).toBeUndefined();
  expect(command.operationId).toBeUndefined();
  expect(commands).toBe(1);
});
