import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const favicon = readFileSync(
  new URL('../public/favicon.svg', import.meta.url),
  'utf8',
);

test('favicon uses a white tile with dark lettering', () => {
  assert.ok(
    favicon.includes('<rect width="64" height="64" rx="13" fill="#fff"/>'),
  );
  assert.ok(favicon.includes('<text x="12" y="48" fill="#171717"'));
});
