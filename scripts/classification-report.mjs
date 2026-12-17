import { readFileSync } from 'node:fs';
import { classifyOfficial } from '../shared/catalog/taxonomy.mjs';
const rows = JSON.parse(
  readFileSync(new URL('../tests/fixtures/classification.json', import.meta.url), 'utf8'),
);
let categoryCorrect = 0,
  tp = 0,
  fp = 0,
  fn = 0;
for (const row of rows) {
  const v = classifyOfficial(row);
  categoryCorrect += Number(v.category === row.category);
  for (const tag of v.tags) {
    if (row.tags.includes(tag)) tp++;
    else fp++;
  }
  for (const tag of row.tags) if (!v.tags.includes(tag)) fn++;
  if (
    v.category !== row.category ||
    v.tags.some((t) => !row.tags.includes(t)) ||
    row.tags.some((t) => !v.tags.includes(t))
  )
    console.log('review:', row.name, {
      expected: row.category,
      actual: v.category,
      tags: v.tags,
      expectedTags: row.tags,
    });
}
console.log(
  JSON.stringify(
    {
      dataset: 'synthetic regression examples only',
      n: rows.length,
      categoryCorrect,
      tagPrecision: tp / (tp + fp || 1),
      tagRecall: tp / (tp + fn || 1),
    },
    null,
    2,
  ),
);
