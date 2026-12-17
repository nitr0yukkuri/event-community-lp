export const guides = [
  {
    slug: 'find-tech-events',
    title: 'IT・技術イベントの探し方',
    summary: '募集サイト、公式サイト、Discordを目的別に使い分ける。',
  },
  {
    slug: 'student-support',
    title: '技術カンファレンスの学生支援・スカラシップ',
    summary: '応募対象、交通費、宿泊費、立替精算の確認手順。',
  },
  {
    slug: 'first-conference',
    title: '初めての技術カンファレンス参加ガイド',
    summary: '参加前の準備と当日の過ごし方。',
  },
  {
    slug: 'student-hackathons',
    title: '学生向けハッカソンの探し方',
    summary: '個人・チーム参加、選考、費用、成果物の条件を比較する。',
  },
  {
    slug: 'kansai-events',
    title: '大阪・関西のITイベントの探し方',
    summary: '地域、開催形式、移動時間、交流の有無から探す。',
  },
  {
    slug: 'discord-event-discovery',
    title: '技術イベント情報をDiscordで集める方法',
    summary: '募集サイトと情報共有コミュニティの役割の違い。',
  },
];
export const categoryContent = Object.freeze({
  '/events/': {
    heading: '技術イベントを探すときの確認ポイント',
    text: '開催日時・場所・募集期限・参加費・対象者を比較し、公式募集ページから申し込んでください。この一覧はコミュニティが掲載を確認した範囲であり、国内の全イベントを網羅するものではありません。',
    guide: 'find-tech-events',
  },
  '/conferences/': {
    heading: '技術カンファレンスの選び方',
    text: '学びたい技術、セッション、開催形式、チケットと交通・宿泊費を比較します。学生の場合は一般チケットとは別の支援募集を確認してください。',
    guide: 'first-conference',
  },
  '/hackathons/': {
    heading: 'ハッカソンの参加条件を比較する',
    text: '個人参加かチーム参加か、対象学年、事前開発の可否、提出物、応募締切を確認してください。賞金や参加費支援は公式要項で確認できたものだけを判断材料にします。',
    guide: 'student-hackathons',
  },
  '/meetups/': {
    heading: '技術勉強会・LTの選び方',
    text: '技術分野、初心者参加の可否、登壇枠と聴講枠、懇親会の別申込を確認します。初参加でも聴講から始められるイベントがありますが、条件は主催者ごとに異なります。',
    guide: 'find-tech-events',
  },
  '/scholarships/': {
    heading: '学生支援制度の比較方法',
    text: '交通費、宿泊費、参加費の支援は別の条件です。専門学校生が対象か、上限額、立替精算、応募締切を公式要項で確認してください。支援ありは現在応募受付中であることを保証しません。',
    guide: 'student-support',
  },
  '/events/kansai/': {
    heading: '大阪・関西で現地参加できるイベントを探す',
    text: '大阪・京都・兵庫・奈良・滋賀・和歌山で開催される掲載済みイベントを確認できます。会場への移動時間、終了時刻、懇親会の別料金も考慮してください。',
    guide: 'kansai-events',
  },
  '/events/online/': {
    heading: 'オンライン開催の技術イベントに参加する',
    text: '配信URLや参加方法、タイムゾーン、録画公開の有無を主催者の公式案内で確認してください。このカテゴリはオンライン開催と登録されたイベントの一覧です。ハイブリッド開催は全イベント検索から確認できます。',
    guide: 'find-tech-events',
  },
});
export const guidePath = (slug) => '/guides/' + slug + '/';
export function breadcrumbSchema(origin, items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: item.name,
      item: new URL(item.path, origin).href,
    })),
  };
}
