import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyOutcomeReport } from '../scripts/outcome-report-eval.mjs';

const consentedOccurrence = {
  consentVerified: true,
  occurrenceConfirmed: true,
  eventStarted: true,
  supportProgramConfirmed: true,
};

// Fixed synthetic regression cases. Unknown wording is not
// mislabeled as negative gold; abstentions reduce recall.
const regressionCases = [
  ['参加する予定です', 'intention', false],
  ['明日参加します', 'intention', false],
  ['申し込んだ！', 'application_report', false],
  ['エントリー完了した', 'application_report', false],
  ['応募しました。', 'application_report', false],
  ['参加登録しました', 'application_report', false],
  ['無事参加できました！', 'attendance_report', false],
  ['昨日行ってきました', 'attendance_report', false],
  ['参加済みです', 'attendance_report', false],
  ['現地で参加しました', 'attendance_report', false],
  ['学生支援に採択された', 'support_granted_report', false],
  ['スカラシップ通りました！', 'support_granted_report', false],
  ['交通費補助の採択連絡が来た', 'support_granted_report', false],
  ['宿泊費支援を受け取りました', 'support_received_report', false],
  ['振込確認できました', 'support_received_report', false],
  ['イベント共有鯖で知って参加してきました', 'attendance_report', true],
  ['共有鯖で知って参加登録しました', 'application_report', true],
  ['鯖の投稿を見て行きました', 'attendance_report', true],
  ['共有鯖で知って宿泊費支援に採択された', 'support_granted_report', true],
  ['参加してきたとは言ってない', null, false],
  ['「参加しました」', null, false],
  ['参加したって友人が言ってた', null, false],
  ['参加しましたか？', null, false],
  ['参加する予定だった', null, false],
  ['申し込んだ人はいる？', null, false],
  ['応募のつもりだった', null, false],
  ['友人が交通費支援に採択された', null, false],
  ['交通費支援に応募しました', null, false],
  ['スカラシップ通りましたか', null, false],
  ['当選しました', null, false],
  ['交通費支援があるらしい', null, false],
  ['共有鯖で知って参加しなかった', null, false],
  ['共有鯖で知って友達が参加しました', null, false],
  ['参加してきました。嘘です', null, false],
  ['現地参加しました\nという例文', null, false],
  ['参加しました？', null, false],
  ['参加してきました（別の開催回）', null, false],
  ['参加したいけど交通費がない', null, false],
  ['参加しました', null, false, { occurrenceConfirmed: false }],
  ['参加してきた', null, false, { consentVerified: false }],
  ['参加しました', null, false, { eventStarted: false }],
];

test('offline regression separates correct, false, unknown, and unsupported reports', () => {
  const counts = { correct: 0, falsePositive: 0, missed: 0, negative: 0, wrong: 0 };
  for (const [phrase, kind, attributedToCommunity, context] of regressionCases) {
    const got = classifyOutcomeReport(phrase, { ...consentedOccurrence, ...context });
    if (kind === null) {
      counts[got === null ? 'negative' : 'falsePositive']++;
    } else if (got?.kind === kind && got.attributedToCommunity === attributedToCommunity) {
      counts.correct++;
    } else {
      counts[got === null ? 'missed' : 'wrong']++;
    }
  }
  assert.deepEqual(counts, { correct: 12, falsePositive: 0, missed: 7, negative: 22, wrong: 0 });
});

test('positive labels are distinct and no report qualifies without explicit context', () => {
  for (const [phrase, kind] of [
    ['参加します', 'intention'],
    ['申し込みました', 'application_report'],
    ['参加してきた', 'attendance_report'],
    ['交通費支援に採択されました', 'support_granted_report'],
    ['交通費支援を受け取りました', 'support_received_report'],
  ]) {
    assert.deepEqual(classifyOutcomeReport(phrase, consentedOccurrence), {
      kind,
      attributedToCommunity: false,
    });
    assert.equal(classifyOutcomeReport(phrase), null);
    assert.equal(classifyOutcomeReport(phrase, { occurrenceConfirmed: true }), null);
    assert.equal(classifyOutcomeReport(phrase, { consentVerified: true }), null);
  }
  assert.equal(classifyOutcomeReport('参加しました'.repeat(30), consentedOccurrence), null);
  assert.equal(classifyOutcomeReport('参加しました\u2028', consentedOccurrence), null);
  assert.equal(classifyOutcomeReport(null, consentedOccurrence), null);
  for (const phrase of ['交通費支援に採択されました', '交通費支援を受け取りました']) {
    assert.equal(
      classifyOutcomeReport(phrase, { ...consentedOccurrence, supportProgramConfirmed: false }),
      null,
    );
    assert.equal(
      classifyOutcomeReport(phrase, {
        consentVerified: true,
        occurrenceConfirmed: true,
        eventStarted: true,
      }),
      null,
    );
  }
  assert.equal(
    classifyOutcomeReport('参加しました', { ...consentedOccurrence, eventStarted: false }),
    null,
  );
});
