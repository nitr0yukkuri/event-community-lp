import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { interpretWithLlm, judgeFragment } from '../../shared/search/llm-intent.mjs';
import { readFileSync } from 'node:fs';
import { INTENT_VERSION } from '../../shared/search/intent.mjs';
import { loadCorpus, validateCorpus, splitNames } from './metrics.mjs';

// Offline prediction generator for the optional LLM path. Output is accepted by
// `run.mjs predictions SPLIT file`. Only the query text and reference time are sent
// to the model; labels never are. Latency is client-side wall time (including the
// network and the rule pass) and is not an in-Worker measurement.
export function restAi({ accountId, token, fetchImpl = fetch }) {
  if (!/^[0-9a-f]{32}$/i.test(accountId ?? '') || !token)
    throw Error('Cloudflare account id (32 hex) and API token are required');
  return {
    run: async (model, input) => {
      if (!/^@cf\/[\w.-]+\/[\w.-]+$/.test(model)) throw Error('Unexpected model name');
      const response = await fetchImpl(
        'https://api.cloudflare.com/client/v4/accounts/' + accountId + '/ai/run/' + model,
        {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        },
      );
      if (!response.ok) throw Error('Workers AI HTTP ' + response.status);
      const body = await response.json();
      if (!body?.success) throw Error('Workers AI request failed');
      return body.result;
    },
  };
}

export async function predictRows({ rows, manifest, ai, model, clock = () => performance.now() }) {
  const env = {
    LLM_INTENT_ENABLED: 'true',
    AI: ai,
    LLM_RATE_LIMIT: { limit: async () => ({ success: true }) },
    ...(model ? { LLM_INTENT_MODEL: model } : {}),
  };
  const entries = [],
    summary = { rows: rows.length, llm: 0, rules: 0, fallback: {} };
  for (const row of rows) {
    const started = clock();
    const result = await interpretWithLlm(row.query, env, Date.parse(row.referenceTime));
    const latencyMs = Math.round((clock() - started) * 100) / 100;
    if (result.source === 'llm') summary.llm++;
    else summary.rules++;
    if (result.llm) summary.fallback[result.llm] = (summary.fallback[result.llm] ?? 0) + 1;
    entries.push({
      id: row.id,
      datasetSha256: manifest.sha256,
      intentVersion: INTENT_VERSION,
      prediction: { status: result.status, args: result.args },
      latencyMs,
    });
  }
  return { entries, summary };
}

// Direct probe of the fragment judge on synthetic leftover phrases. The costly error is
// judging a real condition as filler (silently dropping a requirement): falseFiller.
export async function probeFragments({ items, ai, model, clock = () => performance.now() }) {
  const env = { AI: ai, ...(model ? { LLM_INTENT_MODEL: model } : {}) };
  const out = {
    total: items.length,
    fillerGold: 0,
    conditionGold: 0,
    correct: 0,
    falseFiller: [],
    missedFiller: [],
    unusable: [],
    latencyMs: [],
  };
  for (const item of items) {
    const started = clock();
    const verdict = await judgeFragment(item.text, env);
    out.latencyMs.push(Math.round((clock() - started) * 10) / 10);
    if (item.expected === 'filler') out.fillerGold++;
    else out.conditionGold++;
    if (verdict === null) out.unusable.push(item.text);
    else if (verdict === item.expected) out.correct++;
    else if (verdict === 'filler') out.falseFiller.push(item.text);
    else out.missedFiller.push(item.text);
  }
  const sorted = [...out.latencyMs].sort((a, b) => a - b);
  return {
    ...out,
    latencyMs: {
      p50: sorted[Math.floor(sorted.length * 0.5)],
      p95: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))],
    },
  };
}
export const loadProbe = () =>
  JSON.parse(readFileSync(new URL('../datasets/leftover-probe-v0.1.json', import.meta.url), 'utf8'))
    .items;

async function main() {
  const [split, output, flag] = process.argv.slice(2);
  if (!splitNames.includes(split) || !output || (flag && flag !== '--final'))
    throw Error('Usage: predict-llm.mjs SPLIT output.jsonl [--final]');
  if (split === 'train') throw Error('Training data is not an evaluation split');
  // test and challenge are for a final, pre-registered run only; never tune prompts on them.
  if (split !== 'validation' && flag !== '--final')
    throw Error(
      split +
        ' is reserved for a final run; pass --final only after the prompt and model are frozen',
    );
  const ai = restAi({
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
    token: process.env.CLOUDFLARE_API_TOKEN,
  });
  const corpus = loadCorpus(),
    manifest = validateCorpus(corpus);
  const model = process.env.LLM_INTENT_MODEL || undefined;
  const { entries, summary } = await predictRows({
    rows: corpus.filter((r) => r.split === split),
    manifest,
    ai,
    model,
  });
  writeFileSync(output, entries.map((e) => JSON.stringify(e)).join('\n') + '\n', { flag: 'wx' });
  console.error(
    JSON.stringify({
      split,
      model: model ?? 'default',
      ...summary,
      note: 'latency is client-side wall time; costUsd is not recorded',
    }),
  );
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
