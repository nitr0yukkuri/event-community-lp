export const REGION_GROUPS = Object.freeze({
  kansai: Object.freeze(['大阪府', '京都府', '兵庫県', '奈良県', '滋賀県', '和歌山県']),
  kanto: Object.freeze(['東京都', '神奈川県', '埼玉県', '千葉県', '茨城県', '栃木県', '群馬県']),
  tokai: Object.freeze(['愛知県', '岐阜県', '静岡県', '三重県']),
  kyushu: Object.freeze(['福岡県', '佐賀県', '長崎県', '大分県', '熊本県', '宮崎県', '鹿児島県']),
  hokkaido: Object.freeze(['北海道']),
  tohoku: Object.freeze(['青森県', '岩手県', '宮城県', '秋田県', '山形県', '福島県']),
  hokuriku_koshinetsu: Object.freeze(['富山県', '石川県', '福井県', '新潟県', '山梨県', '長野県']),
  chugoku_shikoku: Object.freeze([
    '鳥取県',
    '島根県',
    '岡山県',
    '広島県',
    '山口県',
    '徳島県',
    '香川県',
    '愛媛県',
    '高知県',
  ]),
});
export const TOPIC_TAGS = Object.freeze({
  frontend: Object.freeze(['frontend']),
  backend: Object.freeze(['backend']),
  infrastructure: Object.freeze(['cloud', 'sre', 'network', 'kubernetes', 'aws', 'azure']),
  mobile: Object.freeze(['mobile']),
  security: Object.freeze(['security']),
});
export const FACET_LABELS = Object.freeze({
  category: Object.freeze({
    conference: 'カンファレンス',
    hackathon: 'ハッカソン',
    meetup: '勉強会・LT',
  }),
  support: Object.freeze({ yes: '学生支援あり' }),
  topic: Object.freeze({
    frontend: 'フロントエンド',
    backend: 'バックエンド',
    infrastructure: 'インフラ・クラウド',
    mobile: 'モバイル',
    security: 'セキュリティ',
  }),
  region: Object.freeze({
    kansai: '関西',
    kanto: '関東',
    tokai: '東海・名古屋',
    kyushu: '九州',
    hokkaido: '北海道',
    tohoku: '東北',
    hokuriku_koshinetsu: '北陸・甲信越',
    chugoku_shikoku: '中国・四国',
    overseas: '海外',
  }),
  format: Object.freeze({ online: 'オンライン' }),
});
// IDs are configured by the Discord adapter. This list contains no real role IDs.
export const ROLE_HINTS = Object.freeze(
  Object.entries(FACET_LABELS).flatMap(([axis, labels]) =>
    Object.keys(labels).map((value) => axis + ':' + value),
  ),
);
export const isRoleHint = (value) => typeof value === 'string' && ROLE_HINTS.includes(value);
