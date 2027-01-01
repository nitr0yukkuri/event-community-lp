// Deterministic wall-clock boundary tests. No network and no real records.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleMcp } from '../shared/mcp/server.mjs';
import { McpBudget } from '../shared/mcp/budget.mjs';
const expireAt = Date.parse('2027-01-05T00:00:00Z');
const token = 'e'.repeat(43);
const payload = JSON.stringify({
  jsonrpc: '2.0',
  id: 1,
  method: 'tools/call',
  params: { name: 'search_events', arguments: {} },
});
const post = (body = payload) =>
  new Request('https://mcp.example.net/mcp', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/json, text/event-stream',
      'Content-Type': 'application/json',
      'MCP-Protocol-Version': '2025-11-25',
    },
    body,
    ...(typeof body === 'string' ? {} : { duplex: 'half' }),
  });
function envFixture() {
  let reads = 0,
    admissions = 0;
  const limiter = { limit: async () => ({ success: true }) };
  const env = {
    EVENTS_DB: {
      prepare() {
        reads++;
        throw Error('unexpected SQL');
      },
    },
    MCP_ACCESS_MODE: 'private_bearer',
    MCP_ENABLED: 'true',
    MCP_RELEASE_APPROVED: 'true',
    CATALOG_ENABLED: 'true',
    MCP_PUBLIC_ORIGIN: 'https://mcp.example.net',
    MCP_PILOT_TOKEN: token,
    MCP_PILOT_EXPIRES_AT: '2027-01-05T00:00:00Z',
    MCP_DAILY_TOOL_LIMIT: '20',
    MCP_RATE_LIMIT: limiter,
    MCP_CLIENT_LIMIT: limiter,
    MCP_BUDGET: {
      idFromName: () => 1,
      get: () => ({
        fetch: async () => {
          admissions++;
          return new Response(null, { status: 204 });
        },
      }),
    },
  };
  return { env, reads: () => reads, admissions: () => admissions };
}
test('pilot expires before streamed body completion: no DO or SQL; stream timeout cancels reader', async (t) => {
  t.mock.method(Date, 'now', () => expireAt - 40);
  const { env, reads, admissions } = envFixture();
  let canceled = false;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(payload.slice(0, 20)));
    },
    cancel() {
      canceled = true;
    },
  });
  const result = await handleMcp(post(stream), env);
  assert.equal(result.status, 408);
  assert.equal(canceled, true);
  assert.equal(reads(), 0);
  assert.equal(admissions(), 0);
});
test('pilot expires during body read even if body completes before wall timer: no DO or SQL', async (t) => {
  let now = expireAt - 3000;
  t.mock.method(Date, 'now', () => now);
  const { env, reads, admissions } = envFixture();
  let controller;
  const stream = new ReadableStream({
    start(c) {
      controller = c;
    },
  });
  // Release exactly when the handler attempts the real body read, after all
  // asynchronous auth and rate-limit checks. No sleeping or timing race.
  const request = post(stream);
  const reader = request.body.getReader.bind(request.body);
  Object.defineProperty(request.body, 'getReader', {
    value: () => {
      const r = reader(),
        original = r.read.bind(r);
      let delivered = false;
      Object.defineProperty(r, 'read', {
        value: () => {
          if (!delivered) {
            delivered = true;
            now = expireAt;
            controller.enqueue(new TextEncoder().encode(payload));
            controller.close();
          }
          return original();
        },
        configurable: true,
      });
      return r;
    },
  });
  const result = await handleMcp(request, env);
  assert.equal(result.status, 404);
  assert.equal(reads(), 0);
  assert.equal(admissions(), 0);
});
test('pilot expires during admission after a successful DO permit: no D1 starts', async (t) => {
  let now = expireAt - 3000,
    permits = 0;
  t.mock.method(Date, 'now', () => now);
  const { env, reads } = envFixture();
  env.MCP_BUDGET = {
    idFromName: () => 1,
    get: () => ({
      fetch: async () => {
        permits++;
        now = expireAt;
        return new Response(null, { status: 204 });
      },
    }),
  };
  const result = await handleMcp(post(), env);
  assert.equal(result.status, 404);
  assert.equal(permits, 1);
  assert.equal(reads(), 0);
});
test('pilot expires while awaiting limiter: no body parsing or DO or SQL', async (t) => {
  let now = expireAt - 3000;
  t.mock.method(Date, 'now', () => now);
  const { env, reads, admissions } = envFixture();
  env.MCP_CLIENT_LIMIT = {
    limit: async () => {
      now = expireAt;
      return { success: true };
    },
  };
  const result = await handleMcp(post(), env);
  assert.equal(result.status, 404);
  assert.equal(admissions(), 0);
  assert.equal(reads(), 0);
});
test('Durable Object refuses a reservation if expired on receipt or during storage read', async (t) => {
  let now = expireAt;
  t.mock.method(Date, 'now', () => now);
  const { env } = envFixture();
  let puts = 0,
    gets = 0;
  const storage = {
    transactionSync: (f) => f(),
    kv: {
      get: () => {
        gets++;
        now = expireAt;
        return undefined;
      },
      put: () => {
        puts++;
      },
    },
  };
  const budget = new McpBudget({ storage }, env);
  const request = () => new Request('https://budget.internal/reserve', { method: 'POST' });
  assert.equal((await budget.fetch(request())).status, 503);
  assert.equal(gets, 0);
  assert.equal(puts, 0);
  now = expireAt - 1000;
  assert.equal((await budget.fetch(request())).status, 503);
  assert.equal(gets, 1);
  assert.equal(puts, 0);
});
