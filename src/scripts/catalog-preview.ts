const target = document.querySelector('#latest-events');
const status = document.querySelector('#latest-status');
const categories: Record<string, string> = {
  conference: 'カンファレンス',
  hackathon: 'ハッカソン',
  meetup: '勉強会・LT',
  other: 'その他',
};
const formats: Record<string, string> = {
  online: 'オンライン',
  offline: '現地開催',
  hybrid: 'ハイブリッド',
};
const registrations: Record<string, string> = {
  open: '募集あり（公式確認時点）',
  closed: '募集終了・受付対象外',
  unknown: '募集状況未確認',
};
const jstDate = new Intl.DateTimeFormat('ja-JP', {
  dateStyle: 'long',
  timeZone: 'Asia/Tokyo',
});
const formatEventDate = (value: unknown) => {
  if (typeof value !== 'string') return '日程未確認';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '日程未確認' : jstDate.format(date);
};

if (target && status) {
  const load = async () => {
    try {
      // Reuse the existing compact first page; the homepage never uses summary counts.
      const response = await fetch('/api/events?window=1', { signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw Error('unavailable');
      const data = await response.json();
      if (!Array.isArray(data.events)) throw Error('invalid');
      const nodes: HTMLElement[] = [];
      for (const event of data.events.slice(0, 3)) {
        if (
          !event ||
          typeof event.name !== 'string' ||
          typeof event.slug !== 'string' ||
          typeof event.url !== 'string' ||
          !/^event-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(event.slug)
        )
          continue;
        let officialUrl: URL;
        try {
          officialUrl = new URL(event.url);
        } catch {
          continue;
        }
        if (officialUrl.protocol !== 'https:' || officialUrl.username || officialUrl.password)
          continue;

        const row = document.createElement('article');
        row.className = 'event-row';
        const main = document.createElement('div');
        main.className = 'event-main';
        const heading = document.createElement('div');
        heading.className = 'event-heading';
        const titleLink = document.createElement('a');
        titleLink.className = 'event-name';
        titleLink.href = officialUrl.href;
        titleLink.rel = 'noopener noreferrer';
        titleLink.textContent = event.name;
        const officialLabel = document.createElement('span');
        officialLabel.className = 'event-official-label';
        officialLabel.textContent = '公式ページ';
        heading.append(titleLink, officialLabel);
        const meta = document.createElement('p');
        meta.className = 'event-meta';
        const details = document.createElement('a');
        details.className = 'event-details';
        details.href = '/events/' + event.slug + '/';
        details.textContent = '掲載情報';
        main.append(heading, meta);
        row.append(main, details);
        const when = formatEventDate(event.start);
        const freshness =
          event.event_recheck_required || event.scholarship_recheck_required
            ? '公式情報を再確認'
            : event.stale
              ? '公式情報の確認から時間が経過'
              : null;
        meta.textContent = [
          when,
          categories[event.category] ?? 'その他',
          formats[event.format] ?? '開催形式未確認',
          event.location,
          event.fee_kind === 'free' ? '無料' : event.fee_kind === 'paid' ? '有料' : '参加費未確認',
          event.support === 'yes' ? '学生支援あり' : null,
          registrations[event.registration_state] ?? '募集状況未確認',
          freshness,
        ]
          .filter(Boolean)
          .join(' · ');
        nodes.push(row);
      }
      target.replaceChildren(...nodes);
      status.textContent = nodes.length
        ? `公開中のイベントを${nodes.length}件表示しています。`
        : '公開済みの共有イベントはまだありません。';
    } catch {
      status.textContent = 'イベントを取得できませんでした。一覧から確認してください。';
    }
  };
  void load();
}
