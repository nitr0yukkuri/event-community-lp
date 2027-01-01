import { validateSearch, PREFECTURES } from './contract.mjs';
export const INTENT_VERSION = 8;
const tagRules = [
  ['go', /Go言語|Golang|\bGo\b/giu],
  ['typescript', /TypeScript|\bTS\b/giu],
  ['javascript', /JavaScript|(?<!\.)\bJS\b/giu],
  ['rust', /\bRust\b/giu],
  ['kotlin', /Kotlin/giu],
  ['php', /PHP/giu],
  ['python', /Python/giu],
  ['sre', /\bSRE\b/giu],
  ['cloud', /クラウド/giu],
  ['kubernetes', /\bKubernetes\b|\bK8s\b/giu],
  ['aws', /\bAWS\b/giu],
  ['azure', /\bAzure\b/giu],
  ['java', /\bJava\b/giu],
  ['cpp', /C\+\+/gu],
  ['network', /ネットワーク/gu],
  ['web', /Web開発/giu],
  ['database', /データベース/gu],
  ['webgpu', /\bWebGPU\b/giu],
  ['webgl', /\bWebGL\b/giu],
  ['threejs', /\bThree\.js\b/giu],
  ['graphics', /グラフィックス/gu],
  ['mobile', /モバイル/gu],
  ['generative_ai', /生成AI|Generative AI/giu],
  ['machine_learning', /機械学習|Machine Learning/giu],
  ['llm', /\bLLM\b|大規模言語モデル/giu],
  ['ai', /\bAI\b/giu],
  ['backend', /バックエンド/gu],
  ['frontend', /フロントエンド/gu],
  ['iot', /IoT/giu],
  ['security', /セキュリティ/gu],
  ['oss', /OSS/giu],
];
const prefectures = PREFECTURES.map((p) => [
  p,
  p === '北海道' ? p : p.replace(/[都府県]$/, ''),
]).sort((a, b) => b[0].length - a[0].length);
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
export function period(now, word) {
  const d = new Date(now + 9 * 3600000),
    day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()),
    monday = day - ((d.getUTCDay() + 6) % 7) * 86400000;
  if (word === '今月' || word === '来月') {
    const m = d.getUTCMonth() + (word === '来月' ? 1 : 0);
    return [
      isoDay(Date.UTC(d.getUTCFullYear(), m, 1)),
      isoDay(Date.UTC(d.getUTCFullYear(), m + 1, 1)),
    ];
  }
  if (word === '週末' || word === '今週末' || word === '来週末') {
    const start = monday + (word === '来週末' ? 12 : 5) * 86400000;
    return [isoDay(start), isoDay(start + 2 * 86400000)];
  }
  const start =
    word === '来週'
      ? monday + 7 * 86400000
      : word === '今週'
        ? monday
        : word === '明日'
          ? day + 86400000
          : day;
  return [isoDay(start), isoDay(start + (['来週', '今週'].includes(word) ? 7 : 1) * 86400000)];
}
export function interpret(raw, now = Date.now(), { includeRemainder = false } = {}) {
  if (typeof raw !== 'string' || raw.length > 240 || !raw.trim() || !Number.isFinite(now))
    return {
      version: INTENT_VERSION,
      status: 'clarify',
      reasons: ['240文字以内で条件を入力してください'],
      args: {},
    };
  let s = raw.normalize('NFKC').trim(),
    args = {},
    reasons = [];
  const take = (key, value, re) => {
    if (!re.test(s)) return;
    re.lastIndex = 0;
    s = s.replace(re, ' ');
    if (Object.hasOwn(args, key) && args[key] !== value)
      reasons.push('複数の ' + key + ' 条件は未対応です');
    else args[key] = value;
  };
  // Only mask an explicitly separate event participation fee for the social-fee
  // ambiguity check. All other safety checks and parsing use the original text.
  const socialFeeCheck = s.replace(
    /(懇親会(?:あり|付き))(?:で|、|,)(?:参加費(?:無料|有料))/gu,
    '$1',
  );
  // Explicitly reject negation, OR, exclusive eligibility, dates/deadlines, amounts,
  // CfP and social fee before matching overlapping positive words.
  if (
    /(?:または|もしくは|どちらか|\bOR\b|以外|除外|不要|なし|ない|じゃない|ではない|限定|だけ|のみ|必須でない|登壇|\bCfP\b|スタッフ|\d[\d,]*\s*(?:円|万円)|支援額|再来週|\d{1,4}[年月日/]|締切.{0,8}(?:今日|明日|来週|今週))/iu.test(
      s,
    ) ||
    /(?:懇親会.{0,8}(?:無料|有料|円)|(?:無料|有料).{0,8}懇親会)/iu.test(socialFeeCheck)
  )
    return {
      version: INTENT_VERSION,
      status: 'clarify',
      args: {},
      reasons: [
        '否定・OR・限定条件・登壇募集・金額・複雑な期間などは公式情報で個別に確認してください。条件を緩和して検索しません。',
      ],
    };
  // Natural-language/MCP remain domestic-only. Never let a leftover judge
  // discard an explicit non-domestic or unsupported partial region.
  const regionCheck = s
    .replace(/北陸[・]甲信越|北陸甲信越|中国[・]四国|中国四国/gu, '')
    .replace(/東海[・]名古屋/gu, '');
  if (/海外|国外|外国|中国(?:地方)?|四国|北陸|甲信越|名古屋/u.test(regionCheck)) {
    return {
      version: INTENT_VERSION,
      status: 'clarify',
      args: {},
      reasons: [
        '国内の対応する地域または都道府県を明示してください。海外は通常検索の開催地域から絞り込めます。',
      ],
    };
  }
  if (
    /(?:今日|明日|今週|来週|今月|来月|週末)/u.test(s) &&
    /(?:締切|期限|応募|申込|申し込|募集)/u.test(s)
  )
    return {
      version: INTENT_VERSION,
      status: 'clarify',
      args: {},
      reasons: ['開催日と応募・募集期限を区別できません。公式情報をご確認ください。'],
    };
  if (
    /専門(?:学校)?学生?でも(?:応募|参加|対象)/u.test(s) &&
    !/(?:支援|スカラシップ|補助|助成)/u.test(s)
  )
    return {
      version: INTENT_VERSION,
      status: 'clarify',
      args: {},
      reasons: [
        '専門学校生の一般参加資格は検索条件として未対応です。公式募集要項を確認してください。',
      ],
    };
  if (
    /(?:交通費|宿泊費)(?:の)?(?:支援|補助|助成)/u.test(s) &&
    !/(?:学生支援|スカラシップ|専門(?:学校)?学生?の支援対象|専門(?:学校)?学生?でも(?:応募|支援対象|対象))/u.test(
      s,
    )
  )
    return {
      version: INTENT_VERSION,
      status: 'clarify',
      args: {},
      reasons: [
        '交通費・宿泊費の検索は学生向けの個別支援に限られます。学生支援を探しているか確認してください。',
      ],
    };
  take(
    'vocationalEligible',
    true,
    /専門(?:学校)?学生?でも(?:応募|支援対象|対象)|専門学生(?:の)?(?:支援|スカラシップ)(?:対象)?/gu,
  );
  take('travelSupport', true, /交通費(?:の)?(?:支援|補助|助成)(?:あり|付き)?/gu);
  take('lodgingSupport', true, /宿泊費(?:の)?(?:支援|補助|助成)(?:あり|付き)?/gu);
  take('support', 'deadline_future', /学生支援(?:の)?(?:応募)?期限前/gu);
  take('support', 'yes', /学生支援(?:あり|付き)?|スカラシップ(?:あり|付き)?/gu);
  take('category', 'hackathon', /ハッカソン/gu);
  take('category', 'conference', /技術カンファレンス|カンファレンス/gu);
  take('category', 'meetup', /勉強会(?:・LT)?|LT会/giu);
  for (const [p, short] of prefectures) take('prefecture', p, new RegExp(p + '|' + short, 'gu'));
  take('region', 'kansai', /関西/gu);
  take('region', 'kanto', /関東/gu);
  take('region', 'tokai', /東海(?:[・]名古屋)?/gu);
  take('region', 'kyushu', /九州/gu);
  take('region', 'tohoku', /東北/gu);
  take('region', 'hokuriku_koshinetsu', /北陸[・]甲信越|北陸甲信越/gu);
  take('region', 'chugoku_shikoku', /中国[・]四国|中国四国/gu);
  take('topic', 'infrastructure', /インフラ(?:[・]クラウド)?/gu);
  take('format', 'hybrid', /ハイブリッド/gu);
  take('format', 'online', /オンライン/gu);
  take('format', 'offline', /オフライン|現地開催/gu);
  for (const [tag, re] of tagRules) take('tag', tag, re);
  take('audience', 'student', /学生向け|学生歓迎/gu);
  take('audience', 'beginner', /初心者向け|初心者歓迎/gu);
  take('networking', 'yes', /懇親会(?:あり|付き)/gu);
  take('fee', 'free', /参加費無料|無料/gu);
  take('fee', 'paid', /参加費有料|有料/gu);
  const dates = [...s.matchAll(/来週末|今週末|週末|今月|来月|今日|明日|今週|来週/gu)].map(
    (m) => m[0],
  );
  if (dates.length > 1) reasons.push('複数の期間が指定されています');
  else if (dates.length === 1) {
    [args.startDate, args.endDate] = period(now, dates[0]);
    s = s.replace(dates[0], ' ');
  }
  // The optional completion path needs the exact remaining text, not the flattened diagnostics.
  const sourceRemainder = s.trim().replace(/\s+/gu, ' ');
  s = s.replace(
    /国内|日本|技術イベント|ITイベント|イベント|エンジニア向け|探して(?:ください)?|探したい|教えて(?:ください)?|見つけたい|ありますか|ある\?|ある？|ある|開催|参加したい|参加できる|応募できる|行きたい|行ける|受けられる|お願い|について|どこ|で|の|が|と|に|を|も|へ|、|。|？|！|\?|!|\s/gu,
    '',
  );
  if (s) reasons.push('未解釈の条件: ' + s.slice(0, 80));
  if (!Object.keys(args).length) reasons.push('具体的な検索条件を指定してください');
  try {
    validateSearch(args);
  } catch {
    reasons.push('条件の組み合わせが不正です');
  }
  return {
    version: INTENT_VERSION,
    status: reasons.length ? 'clarify' : 'ready',
    args,
    reasons,
    ...(includeRemainder && reasons.length ? { sourceRemainder } : {}),
  };
}
export function intentQuery(args) {
  validateSearch(args);
  const p = new URLSearchParams({ country: 'JP' });
  for (const [k, v] of Object.entries(args)) p.set(k, String(v));
  return p.toString();
}
