import test from 'node:test';
import assert from 'node:assert/strict';
import { editorConfig, editorRequest } from '../scripts/editor-client.mjs';
import { createEditorUI } from '../scripts/editor-ui.mjs';
test('editor client adds both Access headers only when explicitly configured', async () => {
  const env = {
    EDITOR_ORIGIN: 'https://editor.example.net',
    EDITOR_TOKEN: 'a'.repeat(43),
    CF_ACCESS_CLIENT_ID: 'id',
    CF_ACCESS_CLIENT_SECRET: 'secret',
  };
  assert.throws(() => editorConfig({ ...env, CF_ACCESS_CLIENT_SECRET: '' }));
  const c = editorConfig(env);
  assert.equal(c.headers['CF-Access-Client-Id'], 'id');
  assert.equal(c.headers['CF-Access-Client-Secret'], 'secret');
  const r = await editorRequest(c, '{"action":"stats"}', async (url, opts) => {
    assert.equal(url, 'https://editor.example.net/editor');
    assert.equal(opts.redirect, 'error');
    return Response.json({ ok: true });
  });
  assert.equal(r.status, 200);
});
test('local editor blocks cross-origin and missing CSRF and never exposes service credentials', async () => {
  const port = 18789,
    origin = 'http://127.0.0.1:' + port;
  let calls = 0;
  const server = createEditorUI({
    config: { headers: { Authorization: 'Bearer PRIVATE' } },
    port,
    csrf: 'csrf-test',
    request: async () => {
      calls++;
      return { status: 200, body: '{"ok":true}' };
    },
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  try {
    const r = await fetch(origin);
    assert.equal(r.status, 200);
    const html = await r.text();
    assert.ok(!html.includes('PRIVATE'));
    assert.ok(html.includes('prepare-confirm'));
    assert.ok(html.includes('同一操作を再送'));
    const post = (headers) =>
      fetch(origin + '/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: '{"action":"stats"}',
      });
    assert.equal(
      (await post({ Origin: 'https://evil.example', 'X-Editor-CSRF': 'csrf-test' })).status,
      403,
    );
    assert.equal((await post({ Origin: origin })).status, 403);
    assert.equal((await post({ Origin: origin, 'X-Editor-CSRF': 'csrf-test' })).status, 200);
    assert.equal(calls, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
