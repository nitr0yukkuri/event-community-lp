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
  assert.match(
    row,
    /datetime="2027-01-22T01:00:00.000Z" title="2027-01-22T10:00\+09:00">10:00 JST/,
  );
  assert.match(row, /金曜日/);
  assert.match(row, /1\/15\(金\) 23:59 JST/);
  assert.match(row, /大阪府/);
  assert.match(row, /梅田/);
  assert.match(row, /募集状況未確認/);
  assert.match(row, /学生支援あり/);
  assert.match(row, /支援期限未確認/);
  assert.match(row, /公式情報の再確認が必要/);
  assert.match(row, /event-topics/);
});

test('result timestamps retain the source local calendar across UTC boundaries and display a cross-year deadline', () => {
  const row = card({
    slug: 'event-12345678-1234-1234-1234-123456789abc',
    name: 'Synthetic international event',
    start: '2027-01-01T00:10:25+14:00',
    start_at: '2026-12-31T10:10:25.000Z',
    deadline: '2026-12-31T23:59-05:00',
    deadline_at: '2027-01-01T04:59:00.000Z',
    category: 'conference',
    format: 'offline',
    location: 'Island',
    address_country: 'KI',
    support: 'unknown',
    registration_state: 'unknown',
    event_phase: 'scheduled',
    tags: [],
  });
  assert.match(row, /2026-12-31T10:10:25.000Z/);
  assert.match(row, /00:10:25 UTC\+14:00/);
  assert.match(row, /金曜日/);
  assert.match(row, /2026年12\/31\(木\) 23:59 UTC-05:00/);
});

test('result location removes only a redundant confirmed Japanese prefecture token', () => {
  const e = {
    slug: 'event-12345678-1234-1234-1234-123456789abc',
    name: 'Synthetic',
    start: '2027-01-01T00:10+09:00',
    start_at: '2026-12-31T15:10:00.000Z',
    category: 'meetup',
    format: 'offline',
    address_region: '大阪府',
    address_country: 'JP',
    location: '大阪・梅田',
    tags: [],
  };
  assert.match(card(e), /大阪・梅田 · 現地開催/);
  assert.doesNotMatch(card(e), /大阪府 · 大阪・梅田/);
  assert.match(card({ ...e, location: '豊中市' }), /大阪府 · 豊中市/);
});

test('a non-Japanese event at UTC+09:00 does not assume the JST timezone label', () => {
  const row = card({
    slug: 'event-12345678-1234-1234-1234-123456789abc',
    name: 'Synthetic',
    start: '2027-01-01T12:00+09:00',
    start_at: '2027-01-01T03:00:00.000Z',
    category: 'meetup',
    format: 'offline',
    address_region: 'Seoul',
    address_country: 'KR',
    location: 'Seoul',
    tags: [],
  });
  assert.match(row, /12:00 UTC\+09:00/);
  assert.doesNotMatch(row, /JST/);
});
