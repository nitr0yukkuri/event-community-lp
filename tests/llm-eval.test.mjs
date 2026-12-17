import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve, sep, basename } from 'node:path';
import { predictRows, restAi, probeFragments, loadProbe } from '../ml/evaluation/predict-llm.mjs';
import { loadCorpus, validateCorpus } from '../ml/evaluation/metrics.mjs';

const script = new URL('../ml/evaluation/predict-llm.mjs', import.meta.url).pathname.replace(
  /^\/([A-Za-z]:)/,
  '$1',
);
const run = new URL('../ml/evaluation/run.mjs', import.meta.url).pathname.replace(
  /^\/([A-Za-z]:)/,
  '$1',
);
const corpus = loadCorpus(),
  manifest = validateCorpus(corpus);
const rows = corpus.filter((r) => r.split === 'validation').slice(0, 20);

test('predictions from the LLM path are accepted by the offline evaluator and expose only queries to the model', async () => {
  const seen = [];
  const ai = {
    run: async (_m, input) => {
      seen.push(JSON.stringify(input));
      return { response: {} };
    },
  };
  const { entries, summary } = await predictRows({ rows, manifest, ai });
  assert.equal(entries.length, rows.length);
  assert.equal(summary.rows, rows.length);
  for (const e of entries) {
    assert.equal(e.datasetSha256, manifest.sha256);
    assert.ok(Number.isFinite(e.latencyMs));
    assert.ok(['ready', 'clarify'].includes(e.prediction.status));
  }
  assert.ok(
    seen.every(
      (s) => !s.includes('expected') && !s.includes('split') && !s.includes(manifest.sha256),
    ),
  );
});

test('a model that finds nothing never makes the evaluator count extra falseReady over the rule baseline', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'intent-eval-'));
  try {
    const all = corpus.filter((r) => r.split === 'validation');
    const { entries } = await predictRows({
      rows: all,
      manifest,
      ai: { run: async () => ({ response: {} }) },
    });
    const file = join(dir, 'p.jsonl');
    writeFileSync(file, entries.map((e) => JSON.stringify(e)).join('\n') + '\n');
    const llm = JSON.parse(
      execFileSync(process.execPath, [run, 'predictions', 'validation', file], {
        encoding: 'utf8',
      }),
    );
    const rules = JSON.parse(
      execFileSync(process.execPath, [run, 'rules', 'validation'], { encoding: 'utf8' }),
    );
    assert.equal(llm.falseReady, rules.falseReady);
    assert.equal(llm.measurements.latencyMs.count, all.length);
  } finally {
    const t = resolve(dir),
      r = resolve(tmpdir());
    assert.ok(t.startsWith(r + sep) && basename(t).startsWith('intent-eval-'));
    rmSync(t, { recursive: true, force: true });
  }
});

test('REST adapter validates configuration, calls the documented endpoint and never leaks the token', async () => {
  assert.throws(() => restAi({ accountId: 'bad', token: 't' }));
  assert.throws(() => restAi({ accountId: 'a'.repeat(32) }));
  let request;
  const ai = restAi({
    accountId: 'a'.repeat(32),
    token: 'secret-token',
    fetchImpl: async (url, init) => {
      request = { url, init };
      return Response.json({ success: true, result: { response: { tag: 'go' } } });
    },
  });
  assert.deepEqual(await ai.run('@cf/meta/llama-3.1-8b-instruct', { messages: [] }), {
    response: { tag: 'go' },
  });
  assert.equal(
    request.url,
    'https://api.cloudflare.com/client/v4/accounts/' +
      'a'.repeat(32) +
      '/ai/run/@cf/meta/llama-3.1-8b-instruct',
  );
  assert.equal(request.init.headers.Authorization, 'Bearer secret-token');
  await assert.rejects(ai.run('../evil', {}), /model name/);
  const failing = restAi({
    accountId: 'a'.repeat(32),
    token: 'secret-token',
    fetchImpl: async () => new Response('secret-token', { status: 500 }),
  });
  await assert.rejects(
    failing.run('@cf/meta/llama-3.1-8b-instruct', {}),
    (e) => /HTTP 500/.test(e.message) && !e.message.includes('secret-token'),
  );
});

test('CLI protects test and challenge splits and requires credentials', () => {
  const env = { ...process.env, CLOUDFLARE_ACCOUNT_ID: '', CLOUDFLARE_API_TOKEN: '' };
  for (const args of [
    ['test', 'x.jsonl'],
    ['challenge', 'x.jsonl'],
    ['train', 'x.jsonl'],
    ['validation'],
  ]) {
    const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env });
    assert.notEqual(r.status, 0, args.join(' '));
  }
  const r = spawnSync(process.execPath, [script, 'validation', 'never-written.jsonl'], {
    encoding: 'utf8',
    env,
  });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /account id/);
  const f = spawnSync(process.execPath, [script, 'test', 'x.jsonl', '--final'], {
    encoding: 'utf8',
    env,
  });
  assert.match(f.stderr, /account id/);
});

test('fragment probe counts a condition judged as filler as the costly error', async () => {
  const items = loadProbe();
  assert.ok(
    items.some((i) => i.expected === 'filler') && items.some((i) => i.expected === 'condition'),
  );
  const perfect = await probeFragments({
    items,
    ai: {
      run: async (_m, input) => ({
        response: { verdict: items.find((i) => i.text === input.messages.at(-1).content).expected },
      }),
    },
  });
  assert.equal(perfect.correct, items.length);
  assert.deepEqual(perfect.falseFiller, []);
  const sloppy = await probeFragments({
    items,
    ai: { run: async () => ({ response: { verdict: 'filler' } }) },
  });
  assert.equal(sloppy.falseFiller.length, items.filter((i) => i.expected === 'condition').length);
  const broken = await probeFragments({
    items,
    ai: { run: async () => ({ response: { nope: 1 } }) },
  });
  assert.equal(broken.unusable.length, items.length);
  assert.equal(broken.correct, 0);
});
