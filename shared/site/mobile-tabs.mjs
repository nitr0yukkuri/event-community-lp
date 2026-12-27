const currentTabForPath = (path) => {
  if (path === '/') return 'home';
  if (path.startsWith('/guides/')) return 'guides';
  if (path === '/about/') return 'about';
  if (
    ['/events', '/conferences', '/hackathons', '/meetups', '/scholarships'].some(
      (prefix) => path === prefix || path.startsWith(prefix + '/'),
    )
  )
    return 'events';
  return '';
};

const escapeAttribute = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character],
  );

export function renderMobileTabBar(
  currentPath = '',
  eventHref = '/events/',
  guidesEnabled = false,
  invite = null,
) {
  const current = currentTabForPath(String(currentPath ?? ''));
  const eventsLink = eventHref === '/#events' ? '/#events' : '/events/';
  const tab = (name, href, label, icon) =>
    '<a class="mobile-tabbar__item" href="' +
    escapeAttribute(href) +
    '" data-tab="' +
    name +
    '"' +
    (current === name ? ' aria-current="page"' : '') +
    (name === 'discord' ? ' rel="noopener noreferrer"' : '') +
    '>' +
    icon +
    '<span>' +
    label +
    '</span></a>';

  return (
    '<nav class="mobile-tabbar" aria-label="スマートフォン用ナビゲーション" data-current-tab="' +
    current +
    '" data-tab-count="' +
    (3 + Number(Boolean(guidesEnabled)) + Number(Boolean(invite))) +
    '">' +
    tab(
      'home',
      '/',
      'ホーム',
      '<svg aria-hidden="true" viewBox="0 0 24 24" focusable="false"><path d="m3.5 10.5 8.5-7 8.5 7v9a1 1 0 0 1-1 1h-5.25v-6.25h-4.5V20.5H4.5a1 1 0 0 1-1-1z" /></svg>',
    ) +
    tab(
      'events',
      eventsLink,
      'イベント',
      '<svg aria-hidden="true" viewBox="0 0 24 24" focusable="false"><rect x="3.5" y="5" width="17" height="16" rx="2" /><path d="M8 3v4M16 3v4M3.5 9.5h17M8 13h.01M12 13h.01M16 13h.01M8 17h.01M12 17h.01" /></svg>',
    ) +
    (guidesEnabled
      ? tab(
          'guides',
          '/guides/',
          'ガイド',
          '<svg aria-hidden="true" viewBox="0 0 24 24" focusable="false"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5zM4 5.5v16M8 7h8M8 10.5h8" /></svg>',
        )
      : '') +
    tab(
      'about',
      '/about/',
      '運営情報',
      '<svg aria-hidden="true" viewBox="0 0 24 24" focusable="false"><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 7.5h.01" /></svg>',
    ) +
    (invite
      ? tab(
          'discord',
          invite,
          'Discord',
          '<svg aria-hidden="true" viewBox="0 0 24 24" focusable="false"><path d="M7 7.5c3.3-1.4 6.7-1.4 10 0l1.5 9a14 14 0 0 1-3 1.7l-.8-1.4M8.5 16.8l-.8 1.4a14 14 0 0 1-3-1.7l1.5-9c1-.5 2-.8 3.1-1M9 12.4h.01M15 12.4h.01M9 15c2 1 4 1 6 0" /></svg>',
        )
      : '') +
    '</nav><script src="/mobile-tabs.js" defer></script>'
  );
}
