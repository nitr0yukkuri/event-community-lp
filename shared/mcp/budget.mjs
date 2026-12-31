import { PILOT_MODE, PILOT_DAILY_LIMIT, pilotActive } from './pilot.mjs';
// One named SQLite Durable Object. Admission is charged before D1 work.
export const budgetLimit = (value) =>
  typeof value === 'string' &&
  /^\d{1,5}$/.test(value) &&
  Number(value) > 0 &&
  Number(value) <= 10000
    ? Number(value)
    : 0;
export function effectiveBudgetLimit(env) {
  const limit = budgetLimit(env.MCP_DAILY_TOOL_LIMIT);
  return env.MCP_ACCESS_MODE === PILOT_MODE && limit > PILOT_DAILY_LIMIT ? 0 : limit;
}
export function reserveDay(storage, day, limit, permitted = () => true) {
  return storage.transactionSync(() => {
    if (!permitted()) return false;
    const row = storage.kv.get('daily');
    if (row && row.day > day) return false;
    const count = row?.day === day ? row.count : 0;
    if (!Number.isSafeInteger(count) || count < 0 || count >= limit) return false;
    if (!permitted()) return false;
    storage.kv.put('daily', { day, count: count + 1 });
    return true;
  });
}
export class McpBudget {
  constructor(ctx, env) {
    this.storage = ctx.storage;
    this.env = env;
  }
  async fetch(request) {
    if (request.method !== 'POST' || new URL(request.url).pathname !== '/reserve')
      return new Response(null, { status: 405 });
    const permitted = () => this.env.MCP_ACCESS_MODE !== PILOT_MODE || pilotActive(this.env);
    const limit = effectiveBudgetLimit(this.env);
    if (!limit || !permitted()) return new Response(null, { status: 503 });
    const now = new Date(Date.now());
    const allowed = reserveDay(this.storage, now.toISOString().slice(0, 10), limit, permitted);
    if (!allowed && !permitted()) return new Response(null, { status: 503 });
    return new Response(null, {
      status: allowed ? 204 : 429,
      headers: { 'Cache-Control': 'no-store' },
    });
  }
}
export async function admitTool(env) {
  const permitted = () => env.MCP_ACCESS_MODE !== PILOT_MODE || pilotActive(env);
  if (!env.MCP_BUDGET || !effectiveBudgetLimit(env) || !permitted()) return 503;
  try {
    const stub = env.MCP_BUDGET.get(env.MCP_BUDGET.idFromName('mcp-global-v1'));
    let timer;
    let response;
    try {
      if (!permitted()) return 503;
      response = await Promise.race([
        stub.fetch('https://budget.internal/reserve', { method: 'POST' }),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error('admission timeout')), 1500);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
    if (!permitted()) return 503;
    return response.status === 204 ? 204 : response.status === 429 ? 429 : 503;
  } catch {
    return 503;
  }
}
