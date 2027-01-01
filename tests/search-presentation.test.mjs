import test from 'node:test';
import assert from 'node:assert/strict';
import { card } from '../shared/site/catalog/markup.mjs';

const now = Date.parse('2027-01-01T00:00:00Z');
const base = {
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
};

test('compact result row presents title, explicit JST date and verification warning without injection', () => {
  const row = card({ ...base, organizer: '主催者 <script>', event_recheck_required: true }, now);
  assert.match(row, /Go &amp; Rust &lt;script&gt;/);
  assert.match(row, /主催者 &lt;script&gt;/);
  assert.doesNotMatch(row, /<script>/);
  assert.match(
    row,
    /datetime="2027-01-22T01:00:00.000Z" title="2027-01-22T10:00\+09:00">1\/22 \(金\) JST/,
  );
  assert.match(row, /公式情報の再確認が必要/);
  assert.match(row, /大阪府/);
  assert.doesNotMatch(row, /締切まで|梅田|募集状況未確認|学生支援あり|event-topics|event-art/);
});

test('JST display crosses the date boundary but original source time remains in the time title', () => {
  const row = card(
    {
      ...base,
      start: '2027-01-01T00:10:25+14:00',
      start_at: '2026-12-31T10:10:25.000Z',
      deadline: '2026-12-31T23:59-05:00',
      deadline_at: '2027-01-01T04:59:00.000Z',
      category: 'conference',
      address_country: 'KI',
    },
    now,
  );
  assert.match(
    row,
    /datetime="2026-12-31T10:10:25.000Z" title="2027-01-01T00:10:25\+14:00">2026\/12\/31 \(木\) JST/,
  );
  assert.match(row, /締切まで24時間以内/);
  assert.doesNotMatch(row, /23:59 UTC/);
});

test('the list includes only concise available location, not full eligibility facts', () => {
  const row = card({ ...base, location: '大阪・梅田', organizer: '架空運営' }, now);
  assert.match(row, /架空運営/);
  assert.match(row, /大阪府/);
  assert.doesNotMatch(row, /大阪・梅田|現地開催|募集状況|参加費|学生支援/);
});

test('an overseas date explicitly converts to the display time zone rather than labeling the source time', () => {
  const row = card(
    {
      ...base,
      start: '2027-01-01T12:00+09:00',
      start_at: '2027-01-01T03:00:00.000Z',
      address_country: 'KR',
      location: 'Seoul',
    },
    now,
  );
  assert.match(row, /title="2027-01-01T12:00\+09:00">1\/1 \(金\) JST/);
});
