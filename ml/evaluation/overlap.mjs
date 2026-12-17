import { pathToFileURL } from 'node:url';
import { loadCorpus, normalizeQuery, validateCorpus } from './metrics.mjs';

function grams(s) {
  const chars = [...normalizeQuery(s)],
    n = Math.min(3, chars.length);
  return new Set(
    Array.from({ length: chars.length - n + 1 }, (_, i) => chars.slice(i, i + n).join('')),
  );
}
export function similarity(a, b) {
  let shared = 0;
  for (const g of a) if (b.has(g)) shared++;
  const total = a.size + b.size - shared;
  return total ? shared / total : 1;
}
export function audit(rows, threshold = 0.8) {
  const items = rows.map((r) => ({ r, grams: grams(r.query) })),
    pairs = {},
    examples = [];
  for (let i = 0; i < items.length; i++)
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i],
        b = items[j];
      if (a.r.split === b.r.split) continue;
      const key = [a.r.split, b.r.split].sort().join(':');
      const p = (pairs[key] ??= { compared: 0, atOrAboveThreshold: 0, maxSimilarity: 0 });
      const score = similarity(a.grams, b.grams);
      p.compared++;
      p.maxSimilarity = Math.max(p.maxSimilarity, score);
      if (score >= threshold) {
        p.atOrAboveThreshold++;
        examples.push({
          a: a.r.id,
          b: b.r.id,
          queryA: a.r.query,
          queryB: b.r.query,
          similarity: score,
        });
      }
    }
  examples.sort(
    (a, b) => b.similarity - a.similarity || a.a.localeCompare(b.a) || a.b.localeCompare(b.b),
  );
  return {
    threshold,
    method: 'NFKC/case/punctuation normalized character trigram Jaccard; lexical screening only',
    pairs,
    examples: examples.slice(0, 30),
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rows = loadCorpus();
  console.log(JSON.stringify({ dataset: validateCorpus(rows), ...audit(rows) }, null, 2));
}
