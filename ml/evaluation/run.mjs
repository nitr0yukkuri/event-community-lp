import { readFileSync, writeFileSync } from 'node:fs';
import { interpret, INTENT_VERSION } from '../../shared/search/intent.mjs';
import {
  evaluate,
  loadCorpus,
  validateCorpus,
  splitNames,
  summarizeMeasurements,
} from './metrics.mjs';

const [mode = 'rules', split = 'validation', file, output] = process.argv.slice(2);
const corpus = loadCorpus(),
  manifest = validateCorpus(corpus);
if (mode === 'export' || mode === 'predict-input') {
  if (!splitNames.includes(split) || file || output)
    throw Error('Usage: export|predict-input SPLIT > data.jsonl');
  for (const r of corpus.filter((r) => r.split === split))
    console.log(
      JSON.stringify(
        mode === 'export'
          ? r
          : {
              id: r.id,
              query: r.query,
              referenceTime: r.referenceTime,
              datasetSha256: manifest.sha256,
              intentVersion: INTENT_VERSION,
            },
      ),
    );
} else {
  if (!splitNames.includes(split)) throw Error('Unknown split');
  const rows = corpus.filter((r) => r.split === split);
  let predict, source, measurements;
  if (mode === 'rules') {
    if (file) throw Error('Usage: rules SPLIT');
    predict = (r) => interpret(r.query, Date.parse(r.referenceTime));
    source = { kind: 'rules', intentVersion: INTENT_VERSION };
  } else if (mode === 'predictions') {
    if (!file) throw Error('Usage: predictions SPLIT predictions.jsonl [report.json]');
    const entries = readFileSync(file, 'utf8')
      .trim()
      .split(/\r?\n/)
      .map((s) => JSON.parse(s));
    const map = new Map(),
      ids = new Set(rows.map((r) => r.id));
    for (const item of entries) {
      if (
        !item ||
        !ids.has(item.id) ||
        map.has(item.id) ||
        item.datasetSha256 !== manifest.sha256 ||
        item.intentVersion !== INTENT_VERSION
      )
        throw Error(
          'Unexpected/duplicate prediction, dataset digest or contract version: ' + item?.id,
        );
      map.set(item.id, item.prediction);
    }
    if (map.size !== rows.length) throw Error('Incomplete prediction file');
    measurements = summarizeMeasurements(entries);
    predict = (r) => map.get(r.id);
    source = {
      kind: 'offline-predictions',
      intentVersion: INTENT_VERSION,
      latencyMeaning: 'operator-provided when available; evaluator lookup time excluded',
    };
  } else throw Error('Unknown mode');
  const report = {
    dataset: manifest,
    split,
    source,
    runtime: process.version,
    platform: process.platform,
    arch: process.arch,
    ...evaluate(rows, predict),
  };
  if (mode === 'predictions') {
    report.latencyMs = null;
    report.measurements = measurements;
  }
  if (output) writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(report, null, 2));
}
