import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reserveDay, budgetLimit, admitTool } from '../shared/mcp/budget.mjs';
test('daily admission is monotonic and resets only on a new UTC day', () => {
  const map = new Map(),
    s = {
      kv: { get: (k) => map.get(k), put: (k, v) => map.set(k, v) },
      transactionSync: (f) => f(),
    };
  assert.equal(reserveDay(s, '2026-12-10', 2), true);
  assert.equal(reserveDay(s, '2026-12-10', 2), true);
  assert.equal(reserveDay(s, '2026-12-10', 2), false);
  assert.equal(reserveDay(s, '2026-12-09', 2), false);
  assert.equal(reserveDay(s, '2026-12-11', 2), true);
  assert.equal(budgetLimit('0'), 0);
  assert.equal(budgetLimit('10001'), 0);
});
test('missing or unavailable global budget fails closed', async () => {
  assert.equal(await admitTool({}), 503);
  assert.equal(
    await admitTool({
      MCP_DAILY_TOOL_LIMIT: '10',
      MCP_BUDGET: {
        idFromName: () => {
          throw Error('unavailable');
        },
      },
    }),
    503,
  );
});
