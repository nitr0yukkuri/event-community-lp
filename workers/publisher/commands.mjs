import { FACET_LABELS } from '../../shared/catalog/facets.mjs';
import { categoryLabels } from '../../shared/catalog/domain.mjs';
const text = (name, description, required = false, max_length = 150) => ({
  type: 3,
  name,
  description,
  required,
  max_length,
});
const choice = (name, description, values, required = false) => ({
  type: 3,
  name,
  description,
  required,
  choices: values.map(([name, value]) => ({ name, value })),
});
const id = text('id', 'イベントID', true, 42);
const version = {
  type: 4,
  name: 'version',
  description: 'プレビューで確認した版番号',
  required: true,
  min_value: 1,
  max_value: 1000000,
};
const fields = () => [
  text('name', '公式イベント名', true, 150),
  text('url', '確認済みの公式HTTPS URL', true, 1200),
  text('start', '開始日時：2027-01-20T10:00+09:00', true, 40),
  choice(
    'category',
    'イベントカテゴリ',
    [
      ['カンファレンス', 'conference'],
      ['ハッカソン', 'hackathon'],
      ['勉強会・LT', 'meetup'],
      ['その他', 'other'],
    ],
    true,
  ),
  choice(
    'format',
    '開催形式',
    [
      ['オンライン', 'online'],
      ['現地', 'offline'],
      ['ハイブリッド', 'hybrid'],
    ],
    true,
  ),
  text('end', '終了日時（オフセット付き）', false, 40),
  text('deadline', '募集期限（オフセット付き）', false, 40),
  text('location', '開催地域・会場', false, 150),
  text('organizer', '主催者', false, 150),
  text('fee', '公式の参加費・通貨', false, 120),
  text('description', '公式情報を確認した独自の紹介文', false, 600),
  choice('event_status', '開催状況', [
    ['予定', 'scheduled'],
    ['延期', 'postponed'],
    ['中止', 'cancelled'],
    ['終了', 'completed'],
  ]),
  choice('registration', '募集状況', [
    ['募集あり', 'open'],
    ['終了', 'closed'],
    ['未確認', 'unknown'],
  ]),
  choice('support', '学生支援', [
    ['あり', 'yes'],
    ['なし', 'no'],
    ['未確認', 'unknown'],
  ]),
  text('support_details', '学生支援の条件・内容', false, 500),
  text('support_url', '学生支援の公式URL', false, 1200),
  text('support_deadline', '学生支援の応募期限（オフセット付き）', false, 40),
  text('venue_name', '会場名', false, 150),
  text('street_address', '番地・住所', false, 200),
  text('address_locality', '市区町村', false, 100),
  text('address_region', '都道府県', false, 100),
  text('address_country', '国コード（JPなど）', false, 2),
  text('postal_code', '郵便番号', false, 20),
];
const sub = (name, description, options = []) => ({ type: 1, name, description, options });
export const commands = [
  {
    type: 1,
    name: 'event',
    description: '公開イベント情報を管理（公開前に公式情報を確認）',
    options: [
      sub('add', '公開用イベントの下書きを登録', fields()),
      sub('edit', 'イベントの新しい版を登録（全項目を入力）', [id, version, ...fields()]),
      sub('preview', '公開前の項目・版を確認', [id]),
      sub('approve', '公式出典・公開範囲を確認済みの版を公開', [id, version]),
      sub('reject', '確認待ちの版を却下', [id, version]),
      sub('unpublish', 'イベントの公開を停止', [id, version]),
      sub('review', '確認待ちのイベントを最大10件表示'),
      sub('stats', '内部の登録・公開・確認待ち件数を表示'),
      sub('refresh', '許可済み公式サイトの情報候補を再確認（自動公開なし）', [id]),
    ],
  },
  { type: 3, name: '公開イベントURLを確認' },
  {
    type: 1,
    name: 'events',
    description: '共有されて公開済みのイベントを自分だけに表示',
    options: [
      choice(
        'category',
        'イベントの種類',
        Object.entries(categoryLabels).map(([k, v]) => [v, k]),
      ),
      { type: 5, name: 'support', description: '学生支援が確認できたイベントのみ' },
      choice('when', '表示期間（既定は開催予定）', [
        ['開催予定', 'upcoming'],
        ['開催終了', 'completed'],
        ['過去（中止・終了未確認含む）', 'past'],
        ['過去を含むすべて', 'all'],
      ]),
      choice('deadline', '一般募集期限（期限前でも受付中とは限りません）', [
        ['期限前', 'future'],
        ['期限経過', 'passed'],
        ['期限未確認', 'unknown'],
      ]),
      choice(
        'region',
        '確認済みの開催地域（現地またはハイブリッド）',
        Object.entries(FACET_LABELS.region).map(([v, label]) => [label, v]),
      ),
      choice(
        'topic',
        '確認済みの技術領域',
        Object.entries(FACET_LABELS.topic).map(([v, label]) => [label, v]),
      ),
      choice('format', '開催形式（オンラインとハイブリッドは別）', [
        ['オンライン', 'online'],
        ['現地開催', 'offline'],
        ['ハイブリッド', 'hybrid'],
      ]),
    ],
  },
];
export function parseCommand(interaction) {
  const data = interaction.data;
  if (interaction.type === 2 && data?.type === 3 && data.name === '公開イベントURLを確認') {
    const selected = data.resolved?.messages?.[data.target_id];
    if (!selected || typeof selected.content !== 'string') throw Error('message unavailable');
    return { name: 'suggest', opts: { content: selected.content.slice(0, 4000) } };
  }
  if (
    interaction.type !== 2 ||
    data?.type !== 1 ||
    data?.name !== 'event' ||
    !Array.isArray(data.options) ||
    data.options.length !== 1
  )
    throw Error('unsupported command');
  const command = data.options[0];
  if (command.type !== 1 || !commands[0].options.some((x) => x.name === command.name))
    throw Error('unsupported command');
  const spec = commands[0].options.find((x) => x.name === command.name).options;
  const opts = Object.create(null);
  for (const option of command.options ?? []) {
    if (
      !spec.some((x) => x.name === option.name && x.type === option.type) ||
      Object.hasOwn(opts, option.name)
    )
      throw Error('unsupported option');
    opts[option.name] = option.value;
  }
  if (spec.some((x) => x.required && !Object.hasOwn(opts, x.name))) throw Error('missing option');
  return { name: command.name, opts };
}
