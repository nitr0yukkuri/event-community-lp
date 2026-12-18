export const SITE_NAME = 'イベント共有鯖';
export const DEFAULT_DISCORD_INVITE_CODE = 'ZUzsuH3cuA';
export function discordInviteCode(configured) {
  return configured ?? DEFAULT_DISCORD_INVITE_CODE;
}
export function discordInviteUrl(code) {
  return typeof code === 'string' && /^[A-Za-z0-9-]{2,64}$/.test(code)
    ? 'https://discord.gg/' + code
    : null;
}
export const TITLE = '学生エンジニア向けテック系Discord｜イベント共有鯖';
export const DESCRIPTION =
  'イベント共有鯖は、学生エンジニア向けに技術イベント情報を共有するDiscordコミュニティです。カンファレンス、勉強会・LT、ハッカソン、学生支援・学生スカラシップなどを扱います。';
export function siteConfig(rawUrl, rawIndexable, inviteCode, rawGuidesIndexable) {
  let url = null;
  try {
    const parsed = new URL(rawUrl);
    if (
      parsed.protocol === 'https:' &&
      parsed.pathname === '/' &&
      !parsed.search &&
      !parsed.hash &&
      !parsed.username &&
      !parsed.password &&
      parsed.hostname.includes('.') &&
      !['localhost', 'example.com', 'example.org', 'example.net'].includes(parsed.hostname) &&
      !parsed.hostname.endsWith('.test') &&
      !parsed.hostname.endsWith('.invalid')
    )
      url = parsed.origin + '/';
  } catch {}
  const validInvite = typeof inviteCode === 'string' && /^[A-Za-z0-9-]{2,64}$/.test(inviteCode);
  const indexable = Boolean(url && rawIndexable === 'true' && validInvite);
  return {
    url,
    indexable,
    guidesIndexable: indexable && rawGuidesIndexable === 'true',
  };
}
export function websiteSchema(url) {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: SITE_NAME,
    url,
    inLanguage: 'ja',
    description: DESCRIPTION,
  };
}
export function robotsText(config) {
  return (
    'User-agent: *\nAllow: /\n' +
    (config.indexable ? 'Sitemap: ' + new URL('/sitemap.xml', config.url).href + '\n' : '')
  );
}
export const staticRoutes = ['/', '/about/'];
export const guideRoutes = [
  '/guides/',
  '/guides/find-tech-events/',
  '/guides/student-support/',
  '/guides/first-conference/',
  '/guides/student-hackathons/',
  '/guides/kansai-events/',
  '/guides/discord-event-discovery/',
];
export function staticSitemapRoutes(config) {
  if (!config.indexable) return [];
  return [...staticRoutes, ...(config.guidesIndexable ? guideRoutes : [])];
}
export function isGuideIndexable(config, path) {
  return config.indexable && config.guidesIndexable && guideRoutes.includes(path);
}
export function sitemapXml(config) {
  const location = config.indexable
    ? staticSitemapRoutes(config)
        .map(
          (path) =>
            '<url><loc>' +
            new URL(path, config.url).href.replace(/&/g, '&amp;').replace(/</g, '&lt;') +
            '</loc></url>',
        )
        .join('')
    : '';
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    location +
    '</urlset>\n'
  );
}
export const faq = [
  {
    question: 'イベント共有鯖とは何ですか？',
    answer:
      'IT・ソフトウェア開発に関連する技術イベントの情報を共有するDiscordコミュニティです。カンファレンス、勉強会、ハッカソン、学生支援などを扱います。',
  },
  {
    question: '学生向けの技術イベントも探せますか？',
    answer:
      '学生向けハッカソンやカンファレンスの参加支援制度なども共有対象です。対象学年、応募締切、費用などは各イベント主催者の公式案内をご確認ください。',
  },
  {
    question: 'イベントの参加申し込みはどこで行いますか？',
    answer:
      'イベントごとの公式サイトや募集ページから申し込んでください。イベント共有鯖は情報共有の場で、各イベントの主催者とは限りません。',
  },
  {
    question: 'Discordコミュニティにはどうやって参加しますか？',
    answer:
      '公開招待リンクが表示されている場合は、このページの「Discordに参加する」から参加できます。',
  },
];
