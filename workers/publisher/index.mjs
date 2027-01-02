import {
  canAutomaticallyFetchEvent,
  guardAutomaticEventRequest,
} from '../../shared/catalog/independent-source-boundary.mjs';
import { catalog } from '../../shared/catalog/repository.mjs';
import { InputError, officialUrl } from '../../shared/catalog/domain.mjs';
import { runMaintenance } from './maintenance.mjs';
import { fetchOfficial, extractCandidates } from '../../shared/sources/official.mjs';
import { parseCommand } from './commands.mjs';
import { isMemberCatalog, catalogAction } from './member-catalog.mjs';
const json = (body, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const ephemeral = (content) => ({
  type: 4,
  data: { content, flags: 64, allowed_mentions: { parse: [] } },
});
const ids = (s) =>
  typeof s === 'string'
    ? s
        .split(',')
        .map((x) => x.trim())
        .filter((x) => /^\d{17,22}$/.test(x))
    : [];
const snowflake = (s) => typeof s === 'string' && /^\d{17,22}$/.test(s);
const hex = (s, length) =>
  typeof s === 'string' && s.length === length * 2 && /^[a-f\d]+$/i.test(s)
    ? Uint8Array.from(s.match(/../g), (x) => parseInt(x, 16))
    : null;
const enc = new TextEncoder();
async function readBody(request, max = 65536) {
  const length = request.headers.get('content-length');
  if (length && Number(length) > max) throw Error('body too large');
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks = [];
  let n = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.byteLength;
      if (n > max) {
        await reader.cancel();
        throw Error('body too large');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(n);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}
export async function verifyRequest(request, publicKey, now = Date.now()) {
  const signature = hex(request.headers.get('x-signature-ed25519'), 64),
    key = hex(publicKey, 32),
    ts = request.headers.get('x-signature-timestamp');
  if (
    !signature ||
    !key ||
    !/^\d{10}$/.test(ts ?? '') ||
    Math.abs(now - Number(ts) * 1000) > 300000
  )
    return null;
  try {
    const body = await readBody(request),
      prefix = enc.encode(ts),
      message = new Uint8Array(prefix.length + body.length);
    message.set(prefix);
    message.set(body, prefix.length);
    const k = await crypto.subtle.importKey('raw', key, { name: 'Ed25519' }, false, ['verify']);
    if (!(await crypto.subtle.verify({ name: 'Ed25519' }, k, signature, message))) return null;
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
  } catch {
    return null;
  }
}
// A member-only pilot must be explicitly restricted to one guild, one channel
// and one owner. Never broaden the operator's guild or accept partial scopes.
function memberScope(i, env) {
  const pilot = [
    env.MEMBER_CATALOG_PILOT_GUILD_ID,
    env.MEMBER_CATALOG_PILOT_CHANNEL_ID,
    env.MEMBER_CATALOG_PILOT_OWNER_ID,
  ];
  if (pilot.every((value) => value === undefined || value === ''))
    return snowflake(env.DISCORD_GUILD_ID) && i.guild_id === env.DISCORD_GUILD_ID;
  if (!pilot.every(snowflake)) return false;
  const [guild, channel, owner] = pilot;
  return (
    i.guild_id === guild &&
    i.context === 0 &&
    (i.channel_id ?? i.channel?.id) === channel &&
    (i.channel?.id == null || i.channel.id === channel) &&
    i.member?.user?.id === owner
  );
}
export function authorized(i, env) {
  return (
    env.PUBLISHER_ENABLED === 'true' &&
    snowflake(env.DISCORD_GUILD_ID) &&
    i.guild_id === env.DISCORD_GUILD_ID &&
    ids(env.PUBLISHER_CHANNEL_IDS).includes(i.channel_id ?? i.channel?.id) &&
    snowflake(i.member?.user?.id) &&
    Array.isArray(i.member?.roles) &&
    i.member.roles.some((role) => ids(env.PUBLISHER_ROLE_IDS).includes(role)) &&
    (i.context == null || i.context === 0)
  );
}
const esc = (s) =>
  String(s ?? '未確認')
    .replace(/[\\*_~`>|\[\]()#]/g, '\\$&')
    .replace(/@/g, '@\u200b');
const limit = (s) => String(s).slice(0, 1850);
function previewResponse(v, e) {
  const lines = [
    'イベント: ' + esc(e.name),
    'カテゴリ: ' + e.category,
    '公式URL: <' + e.url + '>',
    '開催: ' + e.start + ' ～ ' + (e.end ?? '未確認'),
    '形式: ' + e.format + ' / ' + esc(e.location),
    '会場・住所: ' +
      [
        e.venue_name,
        e.street_address,
        e.address_locality,
        e.address_region,
        e.address_country,
        e.postal_code,
      ]
        .filter(Boolean)
        .map(esc)
        .join(' / '),
    '募集: ' + e.registration + ' / ' + (e.deadline ?? '未確認'),
    '参加費: ' + esc(e.fee),
    '開催状況: ' + e.event_status,
    '主催者: ' + esc(e.organizer),
    '学生支援: ' + e.support + ' / ' + esc(e.support_details),
    '支援期限: ' + (e.support_deadline ?? '未確認'),
    '支援URL: ' + (e.support_url ? '<' + e.support_url + '>' : '未確認'),
    '紹介: ' + esc(e.description),
  ];
  const chunks = [];
  let chunk = '';
  for (const line of lines) {
    if (chunk.length + line.length + 1 > 3900) {
      chunks.push(chunk);
      chunk = '';
    }
    chunk += (chunk ? '\\n' : '') + line;
  }
  if (chunk) chunks.push(chunk);
  // Refuse approval preview rather than silently truncate any public field.
  if (chunks.length > 10 || chunks.reduce((n, x) => n + x.length, 0) > 5900)
    return 'プレビューがDiscordの上限を超えました。説明文等を短くして再確認してください。';
  return {
    content:
      'ID: ' +
      v.slug +
      ' / 版: ' +
      v.version +
      ' / ' +
      v.state +
      ' / 公開版: ' +
      (v.publishedVersion ?? 'なし') +
      '\\n公式情報を確認してください。外部公開には別途、管理画面で開催回・版ごとの明示共有許可が必要です。',
    embeds: chunks.map((description) => ({ description })),
  };
}
export async function execute(command, i, db, env = {}, request = fetch, capabilities = []) {
  const c = catalog(db),
    opts = command.opts,
    ctx = { operationId: i.id, actorId: i.member.user.id, capabilities };
  switch (command.name) {
    case 'add':
    case 'edit': {
      const result =
        command.name === 'add'
          ? await c.add(opts, ctx)
          : await c.edit(opts.id, opts.version, opts, ctx);
      return (
        '確認待ちとして登録しました。公式情報を確認し、/event preview → /event approve で承認してください。外部公開には管理画面で開催回の共有許可も必要です。\nID: ' +
        result.slug +
        '\n版: ' +
        result.version +
        (result.replayed ? '（再送済み操作）' : '')
      );
    }
    case 'preview': {
      const v = await c.preview(opts.id),
        e = v.event;
      return previewResponse(v, e);
    }
    case 'approve':
    case 'reject':
    case 'unpublish': {
      if (command.name === 'approve') {
        const v = await c.preview(opts.id);
        if (v.version !== opts.version || typeof previewResponse(v, v.event) === 'string')
          throw new InputError('全項目を確認できる版をプレビューしてください');
      }
      const result = await c.action(command.name, opts.id, opts.version, ctx);
      return (
        {
          approve: '公式情報の版を承認しました。外部公開には開催回の共有許可が必要です。',
          reject: '確認待ちの版を却下しました。以前の公開版は維持されます。',
          unpublish: '公開を停止しました。検索サービスの既存キャッシュは別途対応が必要です。',
        }[command.name] +
        '\nID: ' +
        result.slug +
        ' / 版: ' +
        result.version
      );
    }
    case 'review': {
      const rows = await c.reviewList();
      return limit(
        rows.length
          ? rows.map((r) => esc(r.name) + ' / ' + r.slug + ' / v' + r.version).join('\n')
          : '確認待ちはありません。',
      );
    }
    case 'suggest': {
      // User explicitly selected a message. Do not retain or publish its text or author.
      const candidates = new Set();
      for (const match of opts.content.matchAll(/https:\/\/[^\s<>]+/gi)) {
        try {
          candidates.add(officialUrl(match[0].replace(/[)\]、。,.]+$/u, '')));
        } catch {}
        if (candidates.size >= 5) break;
      }
      return candidates.size
        ? limit(
            '公開候補URL（未登録・未確認）\n' +
              [...candidates].map((x) => '<' + x + '>').join('\n') +
              '\n公式公開情報であることを確認して /event add で登録してください。元の投稿は保存していません。',
          )
        : '公開HTTPS URLの候補が見つかりませんでした。';
    }
    case 'refresh': {
      if (env.SOURCE_FETCH_ENABLED !== 'true')
        throw new InputError('公式情報の自動取得は未有効化です。');
      const v = await c.preview(opts.id);
      if (!(await canAutomaticallyFetchEvent(db, opts.id, true)))
        throw new InputError('独立公式情報は手動確認のみ許可されています。');
      let fetched;
      try {
        fetched = await fetchOfficial(
          v.event.url,
          env.SOURCE_RULES,
          guardAutomaticEventRequest(db, opts.id, request, true),
        );
      } catch {
        throw new InputError(
          '許可済み公式サイトから情報を取得できませんでした。手動で確認してください。',
        );
      }
      let candidates;
      try {
        candidates = extractCandidates(fetched.text, fetched.url, fetched.contentType);
      } catch (e) {
        if (e?.code === 'too_large' || e?.code === 'unsupported')
          throw new InputError('公式ページを自動解析できません。手動で確認してください。');
        throw e;
      }
      if (!candidates.length)
        return '構造化イベント情報が見つかりませんでした。公式サイトを手動確認してください。公開内容は変更していません。';
      const content = candidates
        .slice(0, 3)
        .map((x) =>
          [
            esc(x.name),
            '開始: ' + esc(x.start),
            '終了: ' + esc(x.end),
            '状態: ' + esc(x.eventStatus),
          ].join(' / '),
        )
        .join('\n');
      return limit(
        '公式情報の候補（未承認・自動更新なし）\n取得元: ' +
          fetched.url +
          '\n' +
          content +
          '\n公式ページと照合して /event edit → /event approve を実行してください。',
      );
    }
    case 'stats': {
      const s = await c.stats();
      return '登録: ' + s.total + ' / 公開: ' + s.published + ' / 確認待ち: ' + s.review;
    }
  }
  throw Error('unsupported command');
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export async function complete(i, content, request = fetch) {
  if (
    !snowflake(i.application_id) ||
    typeof i.token !== 'string' ||
    !i.token ||
    i.token.length > 512
  )
    return false;
  const url =
    'https://discord.com/api/v10/webhooks/' +
    i.application_id +
    '/' +
    encodeURIComponent(i.token) +
    '/messages/@original';
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await request(url, {
        method: 'PATCH',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(typeof content === 'string' ? { content: limit(content) } : content),
          allowed_mentions: { parse: [] },
        }),
        signal: AbortSignal.timeout(3000),
      });
      if (r.ok) return true;
      if (r.status === 429) {
        const header = r.headers.get('retry-after');
        if (header === null) return false;
        const retry = Number(header);
        if (!Number.isFinite(retry) || retry < 0 || retry > 2) return false;
        await sleep(Math.ceil(retry * 1000));
        continue;
      }
      if (r.status !== 404 && r.status < 500) return false;
    } catch {}
    if (attempt < 2) await sleep(250 * (attempt + 1));
  }
  return false;
}
export async function handle(request, env, ctx, upstream = fetch) {
  const path = new URL(request.url).pathname;
  if (path !== '/interactions') return new Response('Not Found', { status: 404 });
  if (request.method !== 'POST')
    return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'POST' } });
  const i = await verifyRequest(request, env.DISCORD_PUBLIC_KEY);
  if (
    !i ||
    !snowflake(env.DISCORD_APPLICATION_ID) ||
    i.application_id !== env.DISCORD_APPLICATION_ID
  )
    return json({ error: 'unauthorized' }, 401);
  if (i.type === 1) return json({ type: 1 });
  if (isMemberCatalog(i)) {
    // A member reads exactly the public Site API. Never route this branch through execute(),
    // give it editor capabilities, or consult message history. Disabled unless explicitly enabled.
    if (env.MEMBER_CATALOG_ENABLED !== 'true')
      return json(ephemeral('イベント一覧は現在利用できません。'));
    if (
      !snowflake(i.id) ||
      !memberScope(i, env) ||
      (i.context != null && i.context !== 0) ||
      !snowflake(i.member?.user?.id) ||
      (i.type === 3 && !(i.message?.flags & 64)) ||
      typeof i.token !== 'string' ||
      !i.token ||
      i.token.length > 512
    )
      return json(ephemeral('この操作は利用できません。'));
    let read;
    try {
      read = catalogAction(i, env);
    } catch {
      return json(ephemeral('この操作は利用できません。/events から開き直してください。'));
    }
    ctx.waitUntil(
      (async () => {
        const message = await read(upstream);
        if (!(await complete(i, message, upstream))) console.warn('member_catalog_response_failed');
      })(),
    );
    // Defer a new ephemeral slash response or an update of an existing ephemeral message.
    return json(i.type === 3 ? { type: 6 } : { type: 5, data: { flags: 64 } });
  }
  if (!authorized(i, env) || !snowflake(i.id))
    return json(ephemeral('この操作は許可されていません。'));
  let command;
  try {
    command = parseCommand(i);
  } catch {
    return json(ephemeral('未対応または不正なコマンドです。'));
  }
  if (typeof i.token !== 'string' || !i.token || i.token.length > 512)
    return json(ephemeral('操作情報が不正です。'));
  // Capabilities are derived only after the request and operator have been authorized.
  const capabilities = command.name === 'approve' ? ['catalog:approve'] : [];
  ctx.waitUntil(
    (async () => {
      let message;
      try {
        message = await execute(command, i, env.EVENTS_DB, env, upstream, capabilities);
      } catch (e) {
        message =
          e instanceof InputError ? e.message : '処理に失敗しました。管理者に確認してください。';
        if (!(e instanceof InputError)) console.warn('publisher_command_failed', command.name);
      }
      if (!(await complete(i, message, upstream)))
        console.warn('publisher_response_failed', command.name);
    })(),
  );
  return json({ type: 5, data: { flags: 64 } });
}
export default {
  fetch: handle,
  scheduled(_event, env, ctx) {
    ctx.waitUntil(runMaintenance(env));
  },
};
