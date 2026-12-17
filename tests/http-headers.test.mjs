import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NO_STORE_NOINDEX } from '../shared/http/headers.mjs';

test('shared machine-endpoint headers are fixed and immutable', () => {
  assert.deepEqual(
    { ...NO_STORE_NOINDEX },
    {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  );
  assert.ok(Object.isFrozen(NO_STORE_NOINDEX));
  assert.throws(() => {
    'use strict';
    NO_STORE_NOINDEX['Cache-Control'] = 'public';
  }, TypeError);
});

test('MCP, ingress and editor workers use the shared headers instead of private copies', () => {
  for (const file of [
    'shared/mcp/server.mjs',
    'workers/community-ingress/index.mjs',
    'workers/editor/index.mjs',
  ]) {
    const src = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
    assert.match(src, /NO_STORE_NOINDEX/, file);
    assert.doesNotMatch(
      src,
      /'X-Robots-Tag':'noindex, nofollow'/,
      file + ' still defines its own robots header',
    );
  }
});
