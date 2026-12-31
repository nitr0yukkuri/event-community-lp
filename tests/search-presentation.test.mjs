import test from 'node:test';
import assert from 'node:assert/strict';
import { card } from '../shared/site/catalog/markup.mjs';

test('result row presents real event date, source timezone, deadline and confirmed support without injection', () => {
  const row = card({
    slug: 'event-12345678-1234-1234-1234-123456789abc',
    name: 'Go & Rust <script>',
    start: '2027-01-22T10:00+09:00',
    start_at: '2027-01-22T01:00:00.000Z',
    deadline: '2027-01-15T23:59+09:00',
    deadline_at: '2027-01-15T14:59:00.000Z',
    category: 'meetup',
    format: 'offline',
    location: '梅田',
    address_region: '大阪府',
    address_country: 'JP',
    fee_kind: 'free',
    support: 'yes',
    support_state: 'unknown',
    registration_state: 'unknown',
    event_phase: 'scheduled',
    tags: ['go', 'rust'],
    event_recheck_required: true,
  });
  assert.match(row, /Go &amp; Rust &lt;script&gt;/);
  assert.doesNotMatch(row, /<script>/);
  assert.match(row, /2027-01-22 10:00\+09:00/);
  assert.match(row, /2027-01-15 23:59\+09:00/);
  assert.match(row, /大阪府/);
  assert.match(row, /梅田/);
  assert.match(row, /募集状況未確認/);
  assert.match(row, /学生支援あり/);
  assert.match(row, /支援期限未確認/);
  assert.match(row, /公式情報の再確認が必要/);
  assert.match(row, /event-topics/);
});
