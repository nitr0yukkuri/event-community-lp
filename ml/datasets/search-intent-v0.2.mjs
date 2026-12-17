// v0.1 remains frozen. These labels are authored from the fixed query semantics
// and JST reference date, independently of the system being evaluated.
import { generateCorpus as generateV01 } from './search-intent-v0.1.mjs';
export const DATASET_VERSION = '0.2.0';
const corrected = new Map([
  ['val-unsupported-001', ['北海道で来月開催の勉強会探して', '北海道', 'meetup']],
  ['val-unsupported-005', ['大阪で来月開催のカンファレンス探して', '大阪府', 'conference']],
  ['val-unsupported-009', ['北海道で来月開催のハッカソン探して', '北海道', 'hackathon']],
  ['val-unsupported-014', ['京都で来月開催の勉強会探して', '京都府', 'meetup']],
  ['val-unsupported-017', ['広島で来月開催のカンファレンス探して', '広島県', 'conference']],
  ['val-unsupported-019', ['京都で来月開催のハッカソン探して', '京都府', 'hackathon']],
  ['val-unsupported-022', ['静岡で来月開催の勉強会探して', '静岡県', 'meetup']],
  ['val-unsupported-028', ['東京で来月開催のカンファレンス探して', '東京都', 'conference']],
]);
export function generateCorpus() {
  const found = new Set();
  const rows = generateV01().map((row) => {
    const correction = corrected.get(row.id);
    if (!correction) return row;
    const [query, prefecture, category] = correction;
    if (
      row.query !== query ||
      row.referenceTime !== '2026-12-10T03:00:00.000Z' ||
      row.reason !== 'unsupported_date'
    )
      throw Error('Unexpected historical row: ' + row.id);
    found.add(row.id);
    const { reason, ...unchanged } = row;
    return {
      ...unchanged,
      expected: {
        status: 'ready',
        args: { prefecture, category, startDate: '2027-01-01', endDate: '2027-02-01' },
      },
    };
  });
  if (found.size !== corrected.size) throw Error('Missing historical correction');
  return rows;
}
