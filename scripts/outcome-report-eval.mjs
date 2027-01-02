// Offline synthetic evaluation helper only. Not imported by a runtime entry point.
// A caller cannot establish consent or occurrence identity just by passing these flags.
export function classifyOutcomeReport(text, context) {
  if (
    context?.consentVerified !== true ||
    context?.occurrenceConfirmed !== true ||
    typeof text !== 'string' ||
    text.length === 0 ||
    text.length > 160 ||
    [...text].some((character) => {
      const code = character.codePointAt(0);
      return code < 32 || (code >= 127 && code <= 159) || code === 0x2028 || code === 0x2029;
    })
  ) {
    return null;
  }

  // Match a whole, explicit self-report. Never extract a claim from a free-form
  // sentence, quote, question, third-party anecdote, or negative statement.
  let phrase = text.trim().replace(/[。！!]+$/u, '');
  const attribution = /^(?:イベント共有鯖|共有鯖)で知って/u.exec(phrase);
  if (attribution) {
    phrase = phrase.slice(attribution[0].length).trim();
  }

  let kind = null;
  if (/^(?:参加します|参加予定です|参加する予定です)$/u.test(phrase)) {
    kind = 'intention';
  } else if (/^(?:申し込(?:みました|んだ)|応募しました|参加登録しました)$/u.test(phrase)) {
    kind = 'application_report';
  } else if (
    /^(?:現地参加しました|参加しました|参加してきた|参加してきました|参加済みです|無事参加できました)$/u.test(
      phrase,
    )
  ) {
    if (context.eventStarted !== true) return null;
    kind = 'attendance_report';
  } else if (
    /^(?:交通費支援|宿泊費支援|学生支援|スカラシップ)(?:に採択されました|に採択された|通りました)$/u.test(
      phrase,
    )
  ) {
    if (context.supportProgramConfirmed !== true) return null;
    kind = 'support_granted_report';
  } else if (/^(?:交通費支援|宿泊費支援|学生支援|スカラシップ)を受け取りました$/u.test(phrase)) {
    if (context.supportProgramConfirmed !== true) return null;
    kind = 'support_received_report';
  }

  return kind === null ? null : { kind, attributedToCommunity: attribution !== null };
}
