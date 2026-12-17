// Trusted static operator UI. Server data is assigned through DOM text/value APIs.
function browser(csrf) {
  const $ = (id) => document.getElementById(id);
  const cmd = $('command'),
    out = $('result'),
    status = $('status'),
    rows = $('rows'),
    fields = $('fields'),
    sources = $('sources');
  let busy = false,
    preview = null,
    queue = null,
    offset = 0,
    pending = null,
    selectedCandidate = null;
  const paged = new Set(['reviews', 'observations', 'eventObservations']);
  const mutating = new Set([
    'add',
    'edit',
    'confirm',
    'approve',
    'reject',
    'unpublish',
    'resolve',
    'promote',
  ]);
  const editFields = [
    'name',
    'url',
    'start',
    'end',
    'location',
    'description',
    'registration',
    'fee',
    'source_checked_at',
    'listing_permission',
  ];
  const show = (parent, tag, text) => {
    const e = document.createElement(tag);
    e.textContent = text;
    parent.append(e);
    return e;
  };
  function prepare(a) {
    cmd.value = JSON.stringify(a, null, 2);
    status.textContent = 'コマンドを準備しました。内容を確認して実行してください。';
  }
  function renderPreview(p) {
    preview = p;
    fields.replaceChildren();
    sources.replaceChildren();
    $('preview-title').textContent = p.slug + ' / v' + p.version + ' / ' + p.state;
    if (p.state !== 'REVIEW') return;
    for (const key of editFields) {
      const label = show(fields, 'label', key);
      const input = document.createElement(key === 'description' ? 'textarea' : 'input');
      input.dataset.field = key;
      input.value = p.event[key] ?? '';
      label.append(input);
    }
    for (const key of p.requiredEvidence) {
      const label = show(sources, 'label', key);
      const input = document.createElement('input');
      input.type = 'url';
      input.dataset.evidence = key;
      input.placeholder = '確認した公式情報のURL';
      label.append(input);
    }
  }
  function candidateForm(item, index, extracted) {
    selectedCandidate = { id: item.id, version: item.version, index };
    const section = $('candidate-form');
    section.replaceChildren();
    show(section, 'h3', '候補の登録案');
    show(
      section,
      'p',
      '抽出値は未確認です。公式ページで確認し、日時と必須項目を入力してください。この操作では公開されません。',
    );
    try {
      const u = new URL(item.canonical_url);
      if (u.protocol === 'https:' && !u.username && !u.password) {
        const a = show(section, 'a', '公式ページを開く');
        a.href = u.href;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
      }
    } catch {}
    const field = (key, label, value = '') => {
      const l = show(section, 'label', label);
      const e = document.createElement('input');
      e.dataset.candidateField = key;
      e.value = typeof value === 'string' ? value : '';
      l.append(e);
    };
    const choice = (key, label, values) => {
      const l = show(section, 'label', label);
      const e = document.createElement('select');
      e.dataset.candidateField = key;
      for (const [v, t] of values) {
        const o = document.createElement('option');
        o.value = v;
        o.textContent = t;
        e.append(o);
      }
      l.append(e);
    };
    field('name', 'イベント名', extracted.name);
    field('start', '開催日時（タイムゾーン付き）', extracted.start);
    field('end', '終了日時（任意）', extracted.end);
    const fee =
      typeof extracted.offer_price === 'string' &&
      typeof extracted.offer_currency === 'string' &&
      extracted.offer_price.trim() &&
      extracted.offer_currency.trim()
        ? extracted.offer_price + ' ' + extracted.offer_currency
        : '';
    field('location', '会場・開催地域', extracted.venue_name);
    field('organizer', '主催者', extracted.organizer);
    field('fee', '参加費', fee);
    if (extracted.offer_price != null && !fee)
      show(section, 'p', '参加費の通貨は未確認です。公式情報を確認して入力してください。');
    choice('category', 'カテゴリ', [
      ['', '選択してください'],
      ['conference', 'カンファレンス'],
      ['hackathon', 'ハッカソン'],
      ['meetup', '勉強会・LT'],
      ['other', 'その他'],
    ]);
    choice('format', '開催形式', [
      ['', '選択してください'],
      ['online', 'オンライン'],
      ['offline', '現地'],
      ['hybrid', '併用'],
    ]);
    choice('event_status', '開催状況', [
      ['', '選択してください'],
      ['scheduled', '開催予定'],
      ['postponed', '延期'],
      ['cancelled', '中止'],
      ['completed', '終了'],
    ]);
    field('source_checked_at', '公式情報を確認した日時（タイムゾーン付き）');
    const button = show(section, 'button', '登録案を準備');
    button.type = 'button';
    button.onclick = () => {
      const event = { url: item.canonical_url };
      for (const input of section.querySelectorAll('[data-candidate-field]')) {
        const v = input.value.trim();
        if (v) event[input.dataset.candidateField] = v;
      }
      if (
        !event.name ||
        !event.start ||
        !event.category ||
        !event.format ||
        !event.event_status ||
        !event.source_checked_at
      ) {
        status.textContent =
          '名前・開催日時・カテゴリ・開催形式・開催状況・確認日時を入力してください';
        return;
      }
      prepare({
        action: 'promote',
        id: selectedCandidate.id,
        version: selectedCandidate.version,
        itemIndex: selectedCandidate.index,
        event,
      });
    };
  }
  function renderCandidates(data) {
    for (const item of data) {
      let result, states;
      try {
        result = JSON.parse(item.result_json);
        states = JSON.parse(item.items_json);
      } catch {
        show(rows, 'p', '候補データを読み取れません');
        continue;
      }
      if (!Array.isArray(result?.candidates) || !Array.isArray(states)) continue;
      for (const state of states) {
        if (
          state.state !== 'REVIEW' ||
          !Number.isSafeInteger(state.index) ||
          state.index < 0 ||
          !result.candidates[state.index]
        )
          continue;
        const e = result.candidates[state.index],
          extracted =
            e?.fields && typeof e.fields === 'object' && !Array.isArray(e.fields) ? e.fields : e;
        const row = show(
          rows,
          'div',
          (typeof extracted?.name === 'string' && extracted.name ? extracted.name : '名称未確認') +
            ' / v' +
            String(item.version),
        );
        const button = show(row, 'button', '候補を確認');
        button.type = 'button';
        button.onclick = () => candidateForm(item, state.index, extracted ?? {});
      }
    }
    if (!rows.childElementCount) show(rows, 'p', '確認待ちの候補はありません');
  }
  function renderQueue(data) {
    rows.replaceChildren();
    if (!Array.isArray(data)) return;
    if (!data.length) show(rows, 'p', '該当項目なし');
    if (queue === 'candidates') {
      renderCandidates(data);
      return;
    }
    for (const item of data) {
      const li = show(
        rows,
        'div',
        String(item.name ?? item.slug ?? item.id ?? '候補') +
          ' / v' +
          String(item.version ?? item.revision ?? '-'),
      );
      if (typeof item.slug === 'string') {
        const button = show(li, 'button', 'プレビュー');
        button.onclick = () => {
          $('slug').value = item.slug;
          send({ action: 'preview', slug: item.slug });
        };
      }
    }
  }
  async function send(a) {
    if (busy) return;
    busy = true;
    status.textContent = '実行中';
    $('retry').disabled = true;
    try {
      const r = await fetch('/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Editor-CSRF': csrf },
        body: JSON.stringify(a),
      });
      const data = await r.json();
      out.textContent = JSON.stringify(data, null, 2);
      status.textContent = 'HTTP ' + r.status;
      if (r.ok && data.ok) {
        pending = null;
        if (a.action === 'preview') renderPreview(data.result);
        if (paged.has(a.action) || a.action === 'candidates') renderQueue(data.result);
      } else if (r.status >= 500 || r.status === 429) {
        pending = a;
      } else pending = null;
    } catch {
      pending = a;
      status.textContent = '通信結果が不明です。同一コマンドを再送できます。';
    } finally {
      busy = false;
      $('retry').disabled = !pending;
    }
  }
  function load(action, at = 0) {
    queue = action;
    offset = at;
    selectedCandidate = null;
    $('candidate-form').replaceChildren();
    $('page').textContent = paged.has(action) ? 'offset ' + offset : '';
    $('prev').disabled = !paged.has(action) || offset === 0;
    $('next').disabled = !paged.has(action) || offset >= 10000;
    send(paged.has(action) ? { action, limit: 20, offset } : { action });
  }
  document
    .querySelectorAll('[data-action]')
    .forEach((b) => (b.onclick = () => load(b.dataset.action)));
  $('prev').onclick = () => load(queue, Math.max(0, offset - 20));
  $('next').onclick = () => load(queue, Math.min(10000, offset + 20));
  $('preview').onclick = () => send({ action: 'preview', slug: $('slug').value });
  $('prepare-edit').onclick = () => {
    if (!preview || preview.state !== 'REVIEW') return;
    const event = {};
    for (const input of fields.querySelectorAll('[data-field]')) {
      const key = input.dataset.field;
      const v = input.value;
      if (v !== String(preview.event[key] ?? '')) event[key] = v === '' ? null : v;
    }
    if (!Object.keys(event).length) {
      status.textContent = '変更がありません';
      return;
    }
    prepare({ action: 'edit', slug: preview.slug, version: preview.version, event });
  };
  $('prepare-confirm').onclick = () => {
    if (!preview || preview.state !== 'REVIEW') return;
    const checked_at = $('checked').value.trim();
    if (
      !checked_at ||
      !Number.isFinite(Date.parse(checked_at)) ||
      !/(Z|[+-]\d{2}:\d{2})$/.test(checked_at)
    ) {
      status.textContent = '確認日時をタイムゾーン付きISO形式で入力してください';
      return;
    }
    const entries = [];
    for (const input of sources.querySelectorAll('[data-evidence]')) {
      if (!input.value.trim() || !input.checkValidity()) {
        status.textContent = '公式出典をすべて入力してください';
        return;
      }
      entries.push([input.dataset.evidence, { url: input.value.trim(), checked_at }]);
    }
    prepare({
      action: 'confirm',
      slug: preview.slug,
      version: preview.version,
      event: preview.event,
      sources: Object.fromEntries(entries),
    });
  };
  for (const action of ['approve', 'reject', 'unpublish'])
    $('prepare-' + action).onclick = () => {
      if (!preview) return;
      prepare({
        action,
        slug: preview.slug,
        ...(action === 'unpublish' ? {} : { version: preview.version }),
      });
    };
  $('run').onclick = () => {
    if (busy) return;
    try {
      const a = JSON.parse(cmd.value);
      if (!a || typeof a.action !== 'string') throw Error('Invalid command');
      if (mutating.has(a.action) && !a.operationId) {
        a.operationId = crypto.randomUUID();
        cmd.value = JSON.stringify(a, null, 2);
      }
      if (
        ![
          'stats',
          'reviews',
          'observations',
          'eventObservations',
          'preview',
          'candidates',
        ].includes(a.action) &&
        !confirm('操作 ' + a.action + ' を実行しますか？')
      )
        return;
      send(a);
    } catch {
      status.textContent = 'JSONまたはコマンドが不正です';
    }
  };
  $('retry').onclick = () => {
    if (pending && !busy && confirm('同一コマンドを再送しますか？')) send(pending);
  };
}
export function editorPage(nonce, csrf) {
  return (
    '<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Event Share 管理</title><style nonce="' +
    nonce +
    '">body{font:16px system-ui;max-width:960px;margin:30px auto;padding:16px}button,input,select,textarea{font:inherit;margin:4px;padding:8px}textarea{width:95%;min-height:140px}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#eee;color:#111;padding:16px}label{display:block;margin-top:8px}label input{width:min(95%,640px);display:block}button{cursor:pointer}section{margin:24px 0}</style><h1>Event Share 管理</h1><p>ローカル専用。認証情報はブラウザに保存しません。必ず公式情報を確認してから承認してください。</p><section><h2>確認キュー</h2><button data-action="stats">概要</button><button data-action="reviews">承認待ち</button><button data-action="candidates">新規候補</button><button data-action="observations">学生支援の再確認</button><button data-action="eventObservations">イベント再確認</button><p><button id="prev" disabled>前へ</button><span id="page"></span><button id="next" disabled>次へ</button></p><div id="rows"></div><div id="candidate-form"></div></section><section><h2>イベントの確認</h2><label>slug <input id="slug" autocomplete="off"></label><button id="preview">プレビュー</button><p id="preview-title"></p><div id="fields"></div><button id="prepare-edit">編集を準備</button><h3>公式出典の確認</h3><p>すべての出典を実際に確認した場合だけ入力してください。</p><label>確認日時（例: 2026-12-10T15:00:00+09:00）<input id="checked"></label><div id="sources"></div><button id="prepare-confirm">確認操作を準備</button><button id="prepare-approve">承認を準備</button><button id="prepare-reject">却下を準備</button><button id="prepare-unpublish">公開停止を準備</button></section><section><h2>操作コマンド</h2><p>準備したJSONを確認し、実行を押してください。追加・複雑な編集はJSONで指定できます。自動承認はありません。</p><textarea id="command" spellcheck="false" aria-label="操作JSON">{"action":"stats"}</textarea><button id="run">実行</button><button id="retry" disabled>同一操作を再送</button><p id="status" role="status"></p><pre id="result"></pre></section><script nonce="' +
    nonce +
    '">(' +
    browser.toString() +
    ')(' +
    JSON.stringify(csrf) +
    ');</script></html>'
  );
}
