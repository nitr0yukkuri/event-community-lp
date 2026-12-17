import test from 'node:test';
import assert from 'node:assert/strict';
import { listPage } from '../shared/site/catalog-web.mjs';

test('a disabled catalog offers a route back to the homepage events section', async () => {
  const response = await listPage(new Request('https://community.example.net/events/'), {
    CATALOG_ENABLED: 'false',
  });
  assert.equal(response.status, 404);
  assert.match(await response.text(), /href="\/#events">イベント情報/);
});
