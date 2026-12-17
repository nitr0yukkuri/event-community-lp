import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { generateCorpus, DATASET_VERSION } from '../datasets/search-intent-v0.2.mjs';
import { validateSearch, searchProperties } from '../../shared/search/contract.mjs';

export const splitNames = ['train', 'validation', 'test', 'challenge'];
export const normalizeQuery = (s) =>
  s
    .normalize('NFKC')
    .replace(/[\s\p{P}]/gu, '')
    .toLowerCase();
export const canonical = (x) => JSON.stringify(x, Object.keys(x).sort());
export function loadCorpus() {
  const challenge = JSON.parse(
    readFileSync(new URL('../datasets/challenge-v0.1.json', import.meta.url), 'utf8'),
  );
  const rows = [...generateCorpus(), ...challenge];
  validateCorpus(rows);
  return rows;
}
export function validateCorpus(rows) {
  const ids = new Set(),
    queries = new Set(),
    groups = new Map(),
    counts = {};
  for (const r of rows) {
    if (
      typeof r.id !== 'string' ||
      ids.has(r.id) ||
      !splitNames.includes(r.split) ||
      typeof r.group !== 'string' ||
      !r.group
    )
      throw Error('Invalid or duplicate row: ' + r.id);
    if (
      typeof r.query !== 'string' ||
      !r.query.trim() ||
      r.query.length > 240 ||
      !Number.isFinite(Date.parse(r.referenceTime))
    )
      throw Error('Invalid query/time: ' + r.id);
    const q = normalizeQuery(r.query);
    if (!q || queries.has(q)) throw Error('Normalized query overlap: ' + r.id);
    ids.add(r.id);
    queries.add(q);
    if (groups.has(r.group) && groups.get(r.group) !== r.split)
      throw Error('Group crosses split: ' + r.group);
    groups.set(r.group, r.split);
    counts[r.split] = (counts[r.split] || 0) + 1;
    if (
      !r.expected ||
      !['ready', 'clarify'].includes(r.expected.status) ||
      !r.expected.args ||
      Array.isArray(r.expected.args)
    )
      throw Error('Invalid gold: ' + r.id);
    if (r.expected.status === 'ready') {
      if (!Object.keys(r.expected.args).length) throw Error('Empty gold: ' + r.id);
      validateSearch(r.expected.args);
    } else if (Object.keys(r.expected.args).length || !r.reason)
      throw Error('Clarify needs reason and no actionable args: ' + r.id);
  }
  for (const [k, v] of Object.entries({ train: 700, validation: 150, test: 150, challenge: 40 }))
    if (counts[k] !== v) throw Error('Unexpected count: ' + k);
  return {
    version: DATASET_VERSION,
    counts,
    groups: groups.size,
    sha256: createHash('sha256')
      .update(rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
      .digest('hex'),
  };
}
const rate = (n, d) => (d ? n / d : null);
function percentile(xs, p) {
  if (!xs.length) return null;
  const a = [...xs].sort((x, y) => x - y);
  return a[Math.max(0, Math.ceil(p * a.length) - 1)];
}
// These values are supplied by the operator, not measured by this evaluator.
// Partial coverage is explicit; missing values are never treated as zero.
export function summarizeMeasurements(entries) {
  const latency = [],
    cost = [];
  for (const item of entries) {
    for (const [key, target] of [
      ['latencyMs', latency],
      ['costUsd', cost],
    ]) {
      if (item[key] === undefined || item[key] === null) continue;
      if (typeof item[key] !== 'number' || !Number.isFinite(item[key]) || item[key] < 0)
        throw Error('Invalid measurement: ' + key);
      target.push(item[key]);
    }
  }
  return {
    source: 'operator-provided; not independently verified',
    count: entries.length,
    latencyMs: {
      count: latency.length,
      p50: percentile(latency, 0.5),
      p95: percentile(latency, 0.95),
    },
    costUsd: { count: cost.length, total: cost.length ? cost.reduce((a, b) => a + b, 0) : null },
  };
}
function scoreCounts({ tp, fp, fn }) {
  return {
    tp,
    fp,
    fn,
    precision: rate(tp, tp + fp),
    recall: rate(tp, tp + fn),
    f1: rate(2 * tp, 2 * tp + fp + fn),
  };
}
export function evaluate(rows, predict) {
  const fields = Object.fromEntries(
    Object.keys(searchProperties).map((k) => [k, { tp: 0, fp: 0, fn: 0 }]),
  );
  const byGroup = {},
    failures = [],
    times = [];
  let exact = 0,
    readyGold = 0,
    clarifyGold = 0,
    correctReady = 0,
    correctClarify = 0,
    falseReady = 0,
    overAbstain = 0,
    invalid = 0,
    missingRows = 0,
    addedRows = 0;
  for (const r of rows) {
    const gold = r.expected,
      group = (byGroup[r.group] ??= {
        count: 0,
        exact: 0,
        falseReady: 0,
        overAbstain: 0,
        invalid: 0,
      });
    group.count++;
    const start = performance.now();
    let raw;
    try {
      raw = predict(r);
    } catch {
      raw = null;
    }
    times.push(performance.now() - start);
    let valid = true;
    try {
      if (
        !raw ||
        !['ready', 'clarify'].includes(raw.status) ||
        !raw.args ||
        typeof raw.args !== 'object' ||
        Array.isArray(raw.args)
      )
        throw Error('bad envelope');
      if (raw.status === 'ready') {
        if (!Object.keys(raw.args).length) throw Error('empty ready');
        validateSearch(raw.args);
      } else for (const [key, value] of Object.entries(raw.args)) validateSearch({ [key]: value });
    } catch {
      valid = false;
      invalid++;
      group.invalid++;
    }
    // Invalid model responses fail closed but never receive credit for a correct abstention.
    const effective = valid && raw.status === 'ready' ? raw.args : {};
    const g = gold.status === 'ready' ? gold.args : {};
    const same =
      valid &&
      raw.status === gold.status &&
      (gold.status === 'clarify' || canonical(effective) === canonical(g));
    if (same) {
      exact++;
      group.exact++;
    }
    if (gold.status === 'ready') {
      readyGold++;
      if (valid && raw.status === 'ready') correctReady++;
      else {
        overAbstain++;
        group.overAbstain++;
      }
    } else {
      clarifyGold++;
      if (valid && raw.status === 'clarify') correctClarify++;
      if (raw?.status === 'ready') {
        falseReady++;
        group.falseReady++;
      }
    }
    let missing = false,
      added = false;
    for (const [k, c] of Object.entries(fields)) {
      const hasG = Object.hasOwn(g, k),
        hasP = Object.hasOwn(effective, k);
      if (hasG && hasP && g[k] === effective[k]) c.tp++;
      else {
        if (hasG) {
          c.fn++;
          missing = true;
        }
        if (hasP) {
          c.fp++;
          added = true;
        }
      }
    }
    if (missing) missingRows++;
    if (added) addedRows++;
    if (!same)
      failures.push({
        id: r.id,
        group: r.group,
        query: r.query,
        expected: gold,
        actual: valid ? { status: raw.status, args: raw.args } : null,
        reason: r.reason ?? null,
        invalid: !valid,
      });
  }
  const perField = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, scoreCounts(v)]));
  const micro = scoreCounts(
    Object.values(fields).reduce(
      (a, b) => ({ tp: a.tp + b.tp, fp: a.fp + b.fp, fn: a.fn + b.fn }),
      { tp: 0, fp: 0, fn: 0 },
    ),
  );
  const active = Object.values(perField).filter((x) => x.f1 !== null);
  return {
    count: rows.length,
    exact,
    exactRate: rate(exact, rows.length),
    schemaValidRate: rate(rows.length - invalid, rows.length),
    invalid,
    readyGold,
    clarifyGold,
    correctReady,
    correctClarify,
    falseReady,
    falseReadyRate: rate(falseReady, clarifyGold),
    abstentionRecall: rate(correctClarify, clarifyGold),
    overAbstain,
    overAbstainRate: rate(overAbstain, readyGold),
    missingRows,
    missingRate: rate(missingRows, readyGold),
    addedRows,
    addedRate: rate(addedRows, rows.length),
    micro,
    macroF1: active.length ? active.reduce((s, x) => s + x.f1, 0) / active.length : null,
    perField,
    byGroup,
    latencyMs: {
      p50: percentile(times, 0.5),
      p95: percentile(times, 0.95),
      p99: percentile(times, 0.99),
    },
    failures,
  };
}
