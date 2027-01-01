// Separate aggregate budget database. Never store input, IPs, or model responses.
export const MAX_DAILY_COMPLETIONS = 25;
export function completionBudgetLimit(env) {
  const raw = env.LLM_COMPLETION_DAILY_LIMIT;
  return typeof raw === 'string' && /^[1-9]\d?$/.test(raw) && Number(raw) <= MAX_DAILY_COMPLETIONS
    ? Number(raw)
    : 0;
}
export async function reserveCompletion(env, now) {
  const limit = completionBudgetLimit(env);
  if (!limit || !Number.isFinite(now)) return false;
  const day = new Date(now).toISOString().slice(0, 10);
  const row = await env.LLM_COMPLETION_BUDGET_DB.prepare(
    'INSERT INTO search_completion_budget(day,calls) VALUES(?,1) ' +
      'ON CONFLICT(day) DO UPDATE SET calls=search_completion_budget.calls+1 ' +
      'WHERE search_completion_budget.calls < ? RETURNING calls',
  )
    .bind(day, limit)
    .first();
  return Number.isSafeInteger(row?.calls) && row.calls >= 1 && row.calls <= limit;
}
