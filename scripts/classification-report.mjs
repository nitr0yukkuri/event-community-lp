import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { classifyOfficial } from '../shared/catalog/taxonomy.mjs';

const fixturePath = new URL(
  '../tests/fixtures/classification.json',
  import.meta.url,
);
const fixtureText = readFileSync(fixturePath, 'utf8');
const rows = JSON.parse(fixtureText);
const evaluated = rows.map((expected) => ({
  expected,
  actual: classifyOfficial(expected),
}));
const categories = [
  ...new Set([
    ...rows.map((row) => row.category),
    ...evaluated.map(({ actual }) => actual.category),
  ]),
].sort((a, b) => String(a ?? '').localeCompare(String(b ?? '')));
const tags = [
  ...new Set([
    ...rows.flatMap((row) => row.tags),
    ...evaluated.flatMap(({ actual }) => actual.tags),
  ]),
].sort();
const ratio = (numerator, denominator) =>
  denominator ? numerator / denominator : null;
const f1 = (precision, recall) =>
  precision === null || recall === null || precision + recall === 0
    ? null
    : (2 * precision * recall) / (precision + recall);
const includesTag = (values, tag) => values.includes(tag);

const categoryMetrics = categories.map((category) => {
  const truePositive = evaluated.filter(
    ({ expected, actual }) =>
      expected.category === category && actual.category === category,
  ).length;
  const predicted = evaluated.filter(
    ({ actual }) => actual.category === category,
  ).length;
  const support = evaluated.filter(
    ({ expected }) => expected.category === category,
  ).length;
  const precision = ratio(truePositive, predicted);
  const recall = ratio(truePositive, support);
  return {
    category,
    truePositive,
    predicted,
    support,
    precision,
    recall,
    f1: f1(precision, recall),
  };
});

const tagMetrics = tags.map((tag) => {
  const truePositive = evaluated.filter(
    ({ expected, actual }) =>
      includesTag(expected.tags, tag) && includesTag(actual.tags, tag),
  ).length;
  const predicted = evaluated.filter(
    ({ actual }) => includesTag(actual.tags, tag),
  ).length;
  const support = evaluated.filter(
    ({ expected }) => includesTag(expected.tags, tag),
  ).length;
  const precision = ratio(truePositive, predicted);
  const recall = ratio(truePositive, support);
  return {
    tag,
    truePositive,
    predicted,
    support,
    precision,
    recall,
    f1: f1(precision, recall),
  };
});

let categoryCorrect = 0;
let exactMatch = 0;
let tagTruePositive = 0;
let tagFalsePositive = 0;
let tagFalseNegative = 0;
for (const { expected, actual } of evaluated) {
  if (actual.category === expected.category) categoryCorrect++;
  const missingTags = expected.tags.filter((tag) => !actual.tags.includes(tag));
  const unexpectedTags = actual.tags.filter(
    (tag) => !expected.tags.includes(tag),
  );
  const tagsMatch = missingTags.length === 0 && unexpectedTags.length === 0;
  if (actual.category === expected.category && tagsMatch) exactMatch++;
  tagTruePositive += expected.tags.filter(
    (tag) => actual.tags.includes(tag),
  ).length;
  tagFalseNegative += missingTags.length;
  tagFalsePositive += unexpectedTags.length;
}

const tagPrecision = ratio(tagTruePositive, tagTruePositive + tagFalsePositive);
const tagRecall = ratio(tagTruePositive, tagTruePositive + tagFalseNegative);
const errors = evaluated.flatMap(({ expected, actual }) => {
  const missingTags = expected.tags.filter((tag) => !actual.tags.includes(tag));
  const unexpectedTags = actual.tags.filter(
    (tag) => !expected.tags.includes(tag),
  );
  const hasNoErrors =
    actual.category === expected.category &&
    missingTags.length === 0 &&
    unexpectedTags.length === 0;
  if (hasNoErrors) return [];
  return [
    {
      item: expected.name,
      expectedCategory: expected.category,
      predictedCategory: actual.category,
      missingTags,
      unexpectedTags,
    },
  ];
});
const confusionMatrix = categories.map((expectedCategory) => ({
  expectedCategory,
  predictedCounts: Object.fromEntries(
    categories.map((predictedCategory) => [
      predictedCategory ?? 'unknown',
      evaluated.filter(
        ({ expected, actual }) =>
          expected.category === expectedCategory &&
          actual.category === predictedCategory,
      ).length,
    ]),
  ),
}));

console.log(
  JSON.stringify(
    {
      dataset: {
        kind: 'synthetic regression fixture only',
        path: 'tests/fixtures/classification.json',
        sha256: createHash('sha256').update(fixtureText).digest('hex'),
        itemCount: rows.length,
      },
      taxonomyVersion: evaluated[0]?.actual.version ?? null,
      category: {
        accuracy: ratio(categoryCorrect, rows.length),
        correct: categoryCorrect,
        total: rows.length,
        falsePositiveUnknown: evaluated.filter(
          ({ expected, actual }) =>
            expected.category === null && actual.category !== null,
        ).length,
        falseNegativeUnknown: evaluated.filter(
          ({ expected, actual }) =>
            expected.category !== null && actual.category === null,
        ).length,
        perCategory: categoryMetrics,
        confusionMatrix,
      },
      tags: {
        precision: tagPrecision,
        recall: tagRecall,
        truePositive: tagTruePositive,
        falsePositive: tagFalsePositive,
        falseNegative: tagFalseNegative,
        perTag: tagMetrics,
      },
      exactMatch: {
        correct: exactMatch,
        total: rows.length,
        accuracy: ratio(exactMatch, rows.length),
      },
      itemErrors: errors,
      limitation:
        'Synthetic regression data; not a real-world quality estimate.',
    },
    null,
    2,
  ),
);
