import test from 'node:test';
import assert from 'node:assert/strict';
import { probe } from '../scripts/perf-probe.mjs';
test('performance probe separates successful responses, rejects wrong MIME and stops on rate limit', async () => {
  let n = 0;
  const result = await probe('https://example.net', {
    count: 2,
    pause: async () => {},
    request: async () => {
      n++;
      if (n === 4) return new Response('busy', { status: 429 });
      return new Response('hello', {
        headers: { 'Content-Type': n === 2 ? 'text/plain' : 'text/html' },
      });
    },
  });
  assert.equal(result.ok, false);
  assert.equal(n, 4);
  assert.equal(result.results.length, 2);
  assert.equal(result.results[0].successful, 1);
  assert.equal(result.results[0].statuses.invalid_content_type, 1);
  assert.equal(result.results[1].success_p95_ms, null);
});
