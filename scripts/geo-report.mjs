import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { validateManifest } from '../geo/measure.mjs';
const bytes = readFileSync(new URL('../geo/questions.json', import.meta.url));
const questions = JSON.parse(bytes);
const digest = createHash('sha256').update(bytes).digest('hex');
const [path, origin, manifestPath] = process.argv.slice(2);
if (!path) {
  console.log(
    'Usage: npm run geo:report -- geo-results.local.jsonl https://your-domain.example/ geo-manifest.local.json',
  );
  console.log('Question count:', questions.length, 'SHA256:', digest);
  process.exit(0);
}
if (!origin || !manifestPath)
  throw Error('Supply canonical production origin and experiment manifest');
const rows = readFileSync(path, 'utf8')
  .split(/\r?\n/)
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l));
console.table(
  validateManifest(JSON.parse(readFileSync(manifestPath, 'utf8')), rows, questions, origin, digest),
);
