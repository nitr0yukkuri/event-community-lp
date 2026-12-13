const countNode = document.querySelector<HTMLElement>('#member-count');
const updatedNode = document.querySelector<HTMLElement>('#member-count-updated');

if (countNode && updatedNode) {
  void refreshMemberCount();
}

async function refreshMemberCount() {
  try {
    const response = await fetch('/api/members', {
      headers: {Accept: 'application/json'},
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) throw new Error('Member count is unavailable');

    const data: unknown = await response.json();
    if (!data || typeof data !== 'object') throw new Error('Invalid member snapshot');
    const snapshot = data as {count?: unknown; updatedAt?: unknown; stale?: unknown};
    const count = snapshot.count;
    const updatedAt = typeof snapshot.updatedAt === 'string' ? Date.parse(snapshot.updatedAt) : NaN;
    if (
      typeof count !== 'number' ||
      !Number.isSafeInteger(count) ||
      count < 0 ||
      count > 100_000_000 ||
      !Number.isFinite(updatedAt) ||
      updatedAt > Date.now() + 60_000 ||
      typeof snapshot.stale !== 'boolean'
    ) throw new Error('Invalid member snapshot');

    countNode!.textContent = `${new Intl.NumberFormat('ja-JP').format(count)}人`;
    updatedNode!.textContent = `${snapshot.stale ? '最終取得' : '取得'}：${new Date(updatedAt).toLocaleString('ja-JP', {timeZone: 'Asia/Tokyo'})}`;
  } catch {
    countNode!.textContent = '現在確認できません';
    updatedNode!.textContent = '最新の人数はDiscordでご確認ください';
  }
}
