import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editorPage } from '../scripts/editor-page.mjs';

test('embedded editor configuration cannot terminate its script element', () => {
  const html = editorPage('nonce', '</script><script>alert(1)</script>');
  assert.doesNotMatch(html, /<\/script><script>alert/);
  assert.match(html, /\\u003c\/script>/);
});
