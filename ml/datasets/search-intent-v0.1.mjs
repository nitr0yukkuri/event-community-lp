// Versioned synthetic recipe; labels are authored from semantics, never from the parser.
export const DATASET_VERSION = '0.1.0';
function generateCorpus() {
  const baseTime = '2026-12-10T03:00:00.000Z';
  const tech = [
    ['Go', 'go'],
    ['Rust', 'rust'],
    ['Kotlin', 'kotlin'],
    ['Python', 'python'],
    ['TypeScript', 'typescript'],
    ['Java', 'java'],
    ['PHP', 'php'],
    ['Kubernetes', 'kubernetes'],
    ['WebGPU', 'webgpu'],
    ['SRE', 'sre'],
    ['AWS', 'aws'],
    ['機械学習', 'machine_learning'],
  ];
  const place = [
    ['大阪', '大阪府'],
    ['京都', '京都府'],
    ['東京', '東京都'],
    ['兵庫', '兵庫県'],
    ['福岡', '福岡県'],
    ['愛知', '愛知県'],
    ['北海道', '北海道'],
    ['広島', '広島県'],
    ['静岡', '静岡県'],
    ['奈良', '奈良県'],
  ];
  const kinds = [
    ['勉強会', 'meetup'],
    ['カンファレンス', 'conference'],
    ['ハッカソン', 'hackathon'],
  ];
  const dates = [
    ['今日', '2026-12-10', '2026-12-11'],
    ['明日', '2026-12-11', '2026-12-12'],
    ['今週', '2026-12-07', '2026-12-14'],
    ['来週', '2026-12-14', '2026-12-21'],
  ];
  const audiences = [
    ['学生歓迎', 'student'],
    ['初心者向け', 'beginner'],
  ];
  const fees = [
    ['無料', 'free'],
    ['有料', 'paid'],
  ];
  const formats = [
    ['オンライン', 'online'],
    ['現地開催', 'offline'],
    ['ハイブリッド', 'hybrid'],
  ];
  const rows = [];
  const seen = new Set();
  const product = (...arrays) =>
    arrays.reduce((acc, arr) => acc.flatMap((a) => arr.map((x) => [...a, x])), [[]]);
  const ready = (query, args) => ({ query, expected: { status: 'ready', args } });
  const clarify = (query, reason) => ({ query, expected: { status: 'clarify', args: {} }, reason });
  function group(split, name, count, options, render) {
    // Permute candidate indices without depending on host randomness; stable for a fixed recipe.
    const candidates = options
      .map((o, i) => ({
        o,
        score: (Math.imul(i + 1, 0x9e3779b1) ^ Math.imul(name.length + 17, 0x85ebca6b)) >>> 0,
      }))
      .sort((a, b) => a.score - b.score);
    let n = 0;
    for (const { o } of candidates) {
      const v = render(...o);
      const key = v.query.normalize('NFKC').replace(/\s/gu, '').toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push({
        id: `${name}-${String(++n).padStart(3, '0')}`,
        split,
        group: name,
        referenceTime: baseTime,
        origin: 'synthetic-template',
        ...v,
      });
      if (n === count) break;
    }
    if (n !== count) throw new Error(`Insufficient unique candidates in ${name}: ${n}`);
  }
  group('train', 'train-local-topic', 70, product(place, tech, kinds), (p, t, k) =>
    ready(`${p[0]}で${t[0]}の${k[0]}を探したい`, { prefecture: p[1], tag: t[1], category: k[1] }),
  );
  group('train', 'train-format-fee', 70, product(formats, fees, tech, kinds), (f, e, t, k) =>
    ready(`${f[0]}の${e[0]}の${t[0]}${k[0]}`, {
      format: f[1],
      fee: e[1],
      tag: t[1],
      category: k[1],
    }),
  );
  group('train', 'train-travel-support', 70, product(place, tech, kinds), (p, t, k) =>
    ready(`${p[0]}の交通費支援ありの${t[0]}の${k[0]}`, {
      prefecture: p[1],
      travelSupport: true,
      tag: t[1],
      category: k[1],
    }),
  );
  group('train', 'train-audience', 70, product(audiences, tech, kinds, fees), (a, t, k, e) =>
    ready(`${a[0]}の${t[0]}の${k[0]}で${e[0]}`, {
      audience: a[1],
      tag: t[1],
      category: k[1],
      fee: e[1],
    }),
  );
  group('train', 'train-date', 70, product(dates, tech, kinds), (d, t, k) =>
    ready(`${d[0]}開催の${t[0]}の${k[0]}を教えて`, {
      startDate: d[1],
      endDate: d[2],
      tag: t[1],
      category: k[1],
    }),
  );
  group('train', 'train-network', 70, product(place, tech, kinds), (p, t, k) =>
    ready(`${p[0]}の${t[0]}の${k[0]}で懇親会あり`, {
      prefecture: p[1],
      tag: t[1],
      category: k[1],
      networking: 'yes',
    }),
  );
  group('train', 'train-vocational-support', 70, product(place, tech, kinds), (p, t, k) =>
    ready(`専門学生の支援対象の${p[0]}の${t[0]}${k[0]}`, {
      vocationalEligible: true,
      prefecture: p[1],
      tag: t[1],
      category: k[1],
    }),
  );
  group('train', 'train-exclusive', 70, product(place, tech, kinds), (p, t, k) =>
    clarify(`${p[0]}で学生限定の${t[0]}の${k[0]}`, 'exclusive_eligibility'),
  );
  group(
    'train',
    'train-or',
    70,
    product(tech, tech, kinds).filter(([a, b]) => a[1] !== b[1]),
    (a, b, k) => clarify(`${a[0]}または${b[0]}の${k[0]}`, 'unsupported_or'),
  );
  group(
    'train',
    'train-money-negation',
    70,
    product(place, tech, [
      ['交通費支援が2万円以上の', 'support_amount'],
      ['懇親会なしの', 'negation'],
      ['登壇募集している', 'cfp'],
      ['参加費1000円以下の', 'fee_amount'],
    ]),
    (p, t, c) => clarify(`${p[0]}で${c[0]}${t[0]}のイベント`, c[1]),
  );
  group('validation', 'val-colloquial', 30, product(place, tech, kinds), (p, t, k) =>
    ready(`${p[0]}あたりで${t[0]}の${k[0]}ってある？`, {
      prefecture: p[1],
      tag: t[1],
      category: k[1],
    }),
  );
  group('validation', 'val-network-fee', 30, product(tech, kinds, fees), (t, k, e) =>
    ready(`懇親会付きで参加費${e[0]}の${t[0]}${k[0]}`, {
      networking: 'yes',
      fee: e[1],
      tag: t[1],
      category: k[1],
    }),
  );
  group('validation', 'val-date-support', 30, product(dates, place, kinds), (d, p, k) =>
    ready(`学生支援付きの${k[0]}、${d[0]}に${p[0]}で開催`, {
      support: 'yes',
      category: k[1],
      startDate: d[1],
      endDate: d[2],
      prefecture: p[1],
    }),
  );
  group(
    'validation',
    'val-unsupported',
    30,
    product(place, kinds, [
      ['学生しか参加できへん', 'exclusive_eligibility'],
      ['来月開催の', 'unsupported_date'],
      ['懇親会費が無料の', 'social_fee'],
      ['スタッフ募集中の', 'staff'],
    ]),
    (p, k, c) => clarify(`${p[0]}で${c[0]}${k[0]}探して`, c[1]),
  );
  group('validation', 'val-conflict', 30, product(place, tech, kinds), (p, t, k) =>
    clarify(`${p[0]}の現地開催とオンライン限定の${t[0]}${k[0]}`, 'conflicting_format'),
  );
  group('test', 'test-informal', 30, product(place, tech, kinds), (p, t, k) =>
    ready(`${t[0]}の${k[0]}、${p[0]}でやってるやつ教えてや`, {
      tag: t[1],
      category: k[1],
      prefecture: p[1],
    }),
  );
  group('test', 'test-benefit-combination', 30, product(place, tech, kinds), (p, t, k) =>
    ready(`専門学校生が学生支援対象で交通費補助ありの${t[0]}${k[0]}を${p[0]}で`, {
      vocationalEligible: true,
      travelSupport: true,
      support: 'yes',
      tag: t[1],
      category: k[1],
      prefecture: p[1],
    }),
  );
  group('test', 'test-relative', 30, product(dates, tech, kinds), (d, t, k) =>
    ready(`${t[0]}関連の${k[0]}で${d[0]}行ける無料イベント`, {
      tag: t[1],
      category: k[1],
      startDate: d[1],
      endDate: d[2],
      fee: 'free',
    }),
  );
  group(
    'test',
    'test-unsupported',
    30,
    product(tech, kinds, [
      ['だけは除いて', 'negation'],
      ['でLT登壇できる', 'cfp'],
      ['の懇親会がタダ', 'social_fee'],
      ['で宿泊費支援も必須', 'lodging_support'],
      ['で専門学生も一般参加できる', 'attendance_eligibility'],
    ]),
    (t, k, c) => clarify(`${t[0]}の${k[0]}${c[0]}やつ`, c[1]),
  );
  group(
    'test',
    'test-out-of-domain',
    30,
    product(place, [
      '天気予報を教えて',
      'おすすめのランチは？',
      '求人の年収を教えて',
      'ホテルを予約して',
      '電車の運賃を教えて',
    ]),
    (p, q) => clarify(`${p[0]}の${q}`, 'out_of_domain'),
  );
  return rows;
}
export { generateCorpus };
