import { test } from 'node:test';
import assert from 'node:assert/strict';
import { report } from '../geo/measure.mjs';
const qs = [
  { id: 'q01', group: 'general' },
  { id: 'q02', group: 'support' },
];
const origin = 'https://community.example.net/';
const row = {
  questionId: 'q01',
  experimentId: 'baseline',
  engine: 'ChatGPT',
  model: 'test-model',
  region: 'JP',
  language: 'ja',
  searchEnabled: true,
  measuredAt: '2026-12-10T00:00:00Z',
  trial: 1,
  mentioned: true,
  recommended: true,
  cited: true,
  citationUrls: [origin + 'guides/'],
  accuracy: 'correct',
};
test('exact origin citations, not third party or suffix spoofing', () => {
  for (const u of [
    'https://other.example.net/',
    'https://community.example.net.evil.example/',
    'https://community.example.net:444/',
  ])
    assert.throws(() => report([{ ...row, citationUrls: [u] }], qs, origin), /canonical origin/);
  assert.equal(report([row], qs, origin)[0].citationPct, 100);
  assert.throws(
    () => report([row, { ...row, measuredAt: '2026-12-11T00:00:00Z' }], qs, origin),
    /Duplicate trial/,
  );
});
test('questions receive equal weight and experimental cohorts remain separate', () => {
  const no = {
    ...row,
    questionId: 'q02',
    mentioned: false,
    recommended: false,
    cited: false,
    citationUrls: [],
    accuracy: 'not_applicable',
  };
  const out = report(
    [row, { ...row, trial: 2 }, { ...row, trial: 3 }, no, { ...row, model: 'different' }],
    qs,
    origin,
  );
  const a = out.find((x) => x.model === 'test-model' && x.group === 'all');
  assert.equal(a.citationPct, 50);
  assert.equal(a.questions, 2);
  assert.equal(a.trials, 4);
  assert.equal(out.find((x) => x.model === 'different' && x.group === 'all').questions, 1);
});

import { validateManifest } from '../geo/measure.mjs';
test('manifest rejects wrong paths and dates and exposes incomplete trials', () => {
  const digest = 'a'.repeat(64);
  const m = {
    experimentId: 'baseline',
    deployedCommit: 'b'.repeat(40),
    questionDigest: digest,
    clientVersion: 'test',
    startAt: '2026-12-10T00:00:00Z',
    endAt: '2026-12-10T23:59:59Z',
    trialsPerQuestion: 2,
    publicPaths: ['/guides/'],
  };
  assert.equal(validateManifest(m, [row], qs, origin, digest)[0].complete, false);
  assert.throws(
    () =>
      validateManifest(m, [{ ...row, citationUrls: [origin + 'private/'] }], qs, origin, digest),
    /verified public paths/,
  );
  assert.throws(
    () => validateManifest(m, [{ ...row, measuredAt: '2026-12-11T00:00:00Z' }], qs, origin, digest),
    /outside manifest/,
  );
});
