import { AUDIENCES, TAGS } from '../shared/catalog/taxonomy.mjs';
import { FACET_LABELS } from '../shared/catalog/facets.mjs';

// Trusted static operator UI. Server data is assigned through DOM text/value APIs.
function browser(csrf, tagOptions, audienceOptions, facetLabels) {
  const $ = (id) => document.getElementById(id);
  const cmd = $('command'),
    out = $('result'),
    status = $('status'),
    rows = $('rows'),
    fields = $('fields'),
    sources = $('sources');
  let busy = false,
    preview = null,
    occurrence = null,
    queue = null,
    offset = 0,
    pending = null,
    selectedCandidate = null;
  const paged = new Set(['reviews', 'observations', 'eventObservations', 'failedCandidates']);
  const mutating = new Set([
    'add',
    'edit',
    'confirm',
    'approve',
    'reject',
    'unpublish',
    'addIndependentOfficial',
    'replaceIndependentOfficial',
    'grantIndependentOfficial',
    'regrantIndependentOfficial',
    'revokeIndependentPolicy',
    'grantOccurrence',
    'regrantOccurrence',
    'revokeOccurrence',
    'resolve',
    'promote',
    'promoteManual',
  ]);
  const editFields = [
    'name',
    'url',
    'start',
    'end',
    'category',
    'format',
    'event_status',
    'location',
    'organizer',
    'venue_name',
    'address_region',
    'address_country',
    'description',
    'registration',
    'deadline',
    'fee',
    'fee_kind',
    'networking',
    'support',
    'support_url',
    'support_deadline',
    'support_details',
    'source_checked_at',
    'public_access',
    'technical_relevance',
    'listing_permission',
  ];
  const fieldNames = {
    name: 'イベント名',
    url: '公式URL',
    start: '開催日時',
    end: '終了日時',
    category: 'カテゴリ',
    format: '開催形式',
    event_status: '開催状況',
    location: '会場・開催地域',
    organizer: '主催者',
    venue_name: '会場名',
    address_region: '都道府県',
    address_country: '国コード（例：JP）',
    description: '紹介文',
    registration: '募集状況',
    deadline: '応募期限',
    fee: '参加費',
    fee_kind: '参加費の区分',
    networking: '懇親会',
    support: '学生支援',
    support_url: '学生支援の公式URL',
    support_deadline: '学生支援の応募期限',
    support_details: '学生支援の内容',
    source_checked_at: '編集後に公式情報を確認した日時',
    public_access: '一般公開対象',
    technical_relevance: '技術イベント対象',
    listing_permission: '外部掲載の許諾',
  };
  const choices = {
    category: ['conference', 'hackathon', 'meetup', 'other'],
    format: ['online', 'offline', 'hybrid'],
    event_status: ['scheduled', 'postponed', 'cancelled', 'completed'],
    registration: ['unknown', 'open', 'closed'],
    fee_kind: ['unknown', 'free', 'paid'],
    networking: ['unknown', 'yes', 'no'],
    support: ['unknown', 'yes', 'no'],
    public_access: ['unknown', 'yes', 'no'],
    technical_relevance: ['unknown', 'yes', 'no'],
    listing_permission: ['unknown', 'yes', 'no'],
  };
  const choiceLabels = {
    unknown: '未確認',
    yes: 'はい',
    no: 'いいえ',
    conference: 'カンファレンス',
    hackathon: 'ハッカソン',
    meetup: '勉強会・LT',
    other: 'その他',
    online: 'オンライン',
    offline: '現地',
    hybrid: '併用',
    scheduled: '開催予定',
    postponed: '延期',
    cancelled: '中止',
    completed: '終了',
    open: '受付中',
    closed: '受付終了',
    free: '無料',
    paid: '有料',
  };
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
  function multiFields(parent, key, title, options, selected, attribute) {
    const details = document.createElement('details');
    parent.append(details);
    show(details, 'summary', title);
    const group = document.createElement('fieldset');
    details.append(group);
    show(group, 'legend', title);
    const chosen = new Set(Array.isArray(selected) ? selected : []);
    for (const [value, text] of options) {
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.value = value;
      input.dataset[attribute] = key;
      input.checked = chosen.has(value);
      label.append(input, document.createTextNode(text));
      group.append(label);
    }
  }
  function renderPreview(p) {
    preview = p;
    fields.replaceChildren();
    sources.replaceChildren();
    $('preview-title').textContent = p.slug + ' / v' + p.version + ' / ' + p.state;
    if (p.state !== 'REVIEW') return;
    for (const key of editFields) {
      const label = show(fields, 'label', fieldNames[key] ?? key);
      const input = document.createElement(
        choices[key] ? 'select' : key === 'description' ? 'textarea' : 'input',
      );
      input.dataset.field = key;
      if (choices[key])
        for (const value of choices[key]) {
          const option = document.createElement('option');
          option.value = value;
          option.textContent = choiceLabels[value] ?? value;
          input.append(option);
        }
      input.value =
        key === 'source_checked_at'
          ? ''
          : String(p.event[key] ?? (choices[key]?.includes('unknown') ? 'unknown' : ''));
      if (key === 'source_checked_at')
        input.placeholder = '再確認後に入力（例：2027-01-20T10:00+09:00）';
      label.append(input);
      if (key === 'source_checked_at' && p.event[key])
        show(label, 'small', '前回の確認日時：' + p.event[key]);
    }
    multiFields(fields, 'tags', '技術分野（複数選択可）', tagOptions, p.event.tags, 'fieldArray');
    multiFields(
      fields,
      'audiences',
      '参加対象（確認できたもの）',
      audienceOptions,
      p.event.audiences,
      'fieldArray',
    );
    for (const key of p.requiredEvidence) {
      const label = show(sources, 'label', key);
      const input = document.createElement('input');
      input.type = 'url';
      input.dataset.evidence = key;
      input.placeholder = '確認した公式情報のURL';
      label.append(input);
    }
  }
  function candidateForm(item, index, extracted, manual = false, suggestions = null) {
    selectedCandidate = { id: item.id, version: item.version, index };
    const section = $('candidate-form');
    section.replaceChildren();
    show(section, 'h3', '候補の登録案');
    show(
      section,
      'p',
      manual
        ? '自動取得できなかった候補です。公式ページを確認して入力してください。掲載許諾は自動設定されず、この操作では公開されません。'
        : '抽出値は未確認です。公式ページで確認し、日時と必須項目を入力してください。この操作では公開されません。',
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
    if (suggestions?.requiresReview === true) {
      const labels = (values, dict) =>
        Array.isArray(values)
          ? values.map((v) => (Object.hasOwn(dict, v) ? dict[v] : String(v))).join(' / ')
          : '';
      const roleHints = Array.isArray(suggestions.roleHints)
        ? suggestions.roleHints
            .map((h) => h.label)
            .filter((v) => typeof v === 'string')
            .join(' / ')
        : '';
      show(section, 'h4', '分類の候補（公開情報ではありません）');
      show(
        section,
        'p',
        '公式Webの分類候補：' +
          (labels(suggestions.officialCategories, facetLabels.category) || '分類未確認'),
      );
      show(
        section,
        'p',
        '公式Webから抽出した技術タグ：' +
          (labels(suggestions.officialTags, Object.fromEntries(tagOptions)) || '未確認'),
      );
      if (suggestions.hintsAmbiguous)
        show(
          section,
          'p',
          '1つの公式URLに複数の候補があるため、Discordのヒントは個別イベントに適用しません。',
        );
      else show(section, 'p', 'Discordのロールヒント（未確認）：' + (roleHints || 'なし'));
      show(
        section,
        'p',
        '技術領域の候補：' + (labels(suggestions.candidateTopics, facetLabels.topic) || '未確認'),
      );
      if (suggestions.categoryConflict)
        show(section, 'strong', '分類候補が競合しています。公式情報を優先して選択してください。');
      show(
        section,
        'p',
        'ロールは分類の手掛かりに過ぎません。以下の入力・公式出典の確認は運営者が行います。',
      );
    }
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
    field('address_region', '都道府県（正式名称）', extracted.address_region);
    field('address_country', '国コード（JPなど）', extracted.address_country);
    field('deadline', '一般募集期限（任意・タイムゾーン付き）', extracted.deadline);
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
    choice('registration', '募集状況（公式確認）', [
      ['unknown', '未確認'],
      ['open', '募集あり'],
      ['closed', '募集終了'],
    ]);
    choice('support', '学生支援（公式確認）', [
      ['unknown', '未確認'],
      ['yes', 'あり'],
      ['no', 'なし'],
    ]);
    field('support_url', '学生支援公式URL');
    field('support_deadline', '学生支援期限（任意・タイムゾーン付き）');
    field('support_details', '学生支援の公式確認内容');
    multiFields(section, 'tags', '技術分野（複数選択可）', tagOptions, [], 'candidateArray');
    multiFields(
      section,
      'audiences',
      '参加対象（確認できたもの）',
      audienceOptions,
      [],
      'candidateArray',
    );
    field('source_checked_at', '公式情報を確認した日時（タイムゾーン付き）');
    const identity = show(section, 'button', '同じ公式URLの登録済み開催回を確認');
    identity.type = 'button';
    identity.onclick = () => {
      const start = section.querySelector('[data-candidate-field="start"]').value.trim();
      send({ action: 'identityMatches', url: item.canonical_url, ...(start ? { start } : {}) });
    };
    show(
      section,
      'p',
      '照会結果は画面下部に表示されます。同じURL・日時でも同一イベントとは限りません。公式情報を確認して判断してください。',
    );
    const button = show(section, 'button', '登録案を準備');
    button.type = 'button';
    button.onclick = () => {
      const event = { url: item.canonical_url };
      for (const input of section.querySelectorAll('[data-candidate-field]')) {
        const v = input.value.trim();
        if (v) event[input.dataset.candidateField] = v;
      }
      for (const key of ['tags', 'audiences']) {
        const values = [
          ...section.querySelectorAll('[data-candidate-array="' + key + '"]:checked'),
        ].map((input) => input.value);
        if (values.length) event[key] = values;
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
        action: manual ? 'promoteManual' : 'promote',
        id: selectedCandidate.id,
        version: selectedCandidate.version,
        ...(manual ? {} : { itemIndex: selectedCandidate.index }),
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
        button.onclick = () =>
          candidateForm(
            item,
            state.index,
            extracted ?? {},
            false,
            item.classification_suggestions?.[state.index],
          );
      }
    }
    if (!rows.childElementCount) show(rows, 'p', '確認待ちの候補はありません');
  }
  function renderFailedCandidates(data) {
    const labels = {
      unsupported: '自動取得の対象外',
      no_event: 'イベント情報を抽出できません',
      not_found: '公式ページが見つかりません',
      forbidden: '取得を許可されていません',
      rate_limited: '取得制限',
      attempt_limit: '再試行の上限',
      unavailable: '取得に失敗',
      too_large: 'ページが大きすぎます',
      result_too_large: '抽出結果が大きすぎます',
      invalid_source: '取得元を確認できません',
    };
    for (const item of data) {
      const row = show(
        rows,
        'div',
        String(item.canonical_url ?? 'URL未確認') +
          ' / ' +
          (labels[item.error_code] ?? '取得に失敗'),
      );
      row.dataset.candidateId = String(item.id ?? '');
      const button = show(row, 'button', '手動で確認');
      button.type = 'button';
      button.onclick = () => candidateForm(item, null, {}, true);
    }
  }
  function renderQueue(data) {
    rows.replaceChildren();
    if (!Array.isArray(data)) return;
    if (!data.length) show(rows, 'p', '該当項目なし');
    if (queue === 'candidates') {
      renderCandidates(data);
      return;
    }
    if (queue === 'failedCandidates') {
      renderFailedCandidates(data);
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
        if (a.action === 'preview') {
          occurrence = null;
          renderPreview(data.result);
        }
        if (a.action === 'occurrenceStatus') {
          occurrence = data.result;
          status.textContent = '開催回公開状態を取得しました。公式根拠と版を確認してください。';
        }
        if (
          [
            'grantOccurrence',
            'regrantOccurrence',
            'revokeOccurrence',
            'grantIndependentOfficial',
            'regrantIndependentOfficial',
            'revokeIndependentPolicy',
          ].includes(a.action)
        )
          occurrence = null;
        if (a.action === 'identityMatches') {
          status.textContent = '登録済み開催回の照会結果です。自動統合・変更は行っていません。';
        }
        if (paged.has(a.action) || a.action === 'candidates') renderQueue(data.result);
        if (
          ['addIndependentOfficial', 'replaceIndependentOfficial'].includes(a.action) &&
          typeof data.result?.slug === 'string'
        ) {
          $('slug').value = data.result.slug;
          occurrence = null;
          status.textContent =
            '独立した公式情報の承認待ち版を作成しました。別途確認・承認してください。';
        }
        if (a.action === 'promoteManual' && typeof data.result?.slug === 'string') {
          $('slug').value = data.result.slug;
          for (const row of rows.children) if (row.dataset.candidateId === a.id) row.remove();
          $('candidate-form').replaceChildren();
          status.textContent = '承認待ちの下書きを作成しました。プレビューして確認してください。';
        }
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
      if (key === 'source_checked_at') continue;
      const v = input.value;
      if (v !== String(preview.event[key] ?? '')) event[key] = v === '' ? null : v;
    }
    for (const key of ['tags', 'audiences']) {
      const values = [...fields.querySelectorAll('[data-field-array="' + key + '"]:checked')].map(
        (input) => input.value,
      );
      const previous = Array.isArray(preview.event[key]) ? preview.event[key] : [];
      if (values.length !== previous.length || values.some((value) => !previous.includes(value)))
        event[key] = values;
    }
    const checked = fields.querySelector('[data-field="source_checked_at"]').value.trim();
    if (!Object.keys(event).length && !checked) {
      status.textContent = '変更がありません';
      return;
    }
    if (
      !checked ||
      !Number.isFinite(Date.parse(checked)) ||
      !/(Z|[+-]\d{2}:\d{2})$/.test(checked)
    ) {
      status.textContent = '編集後に確認した日時をタイムゾーン付きISO形式で入力してください';
      return;
    }
    event.source_checked_at = checked;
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
  $('occurrence-status').onclick = () => {
    occurrence = null;
    send({ action: 'occurrenceStatus', slug: $('slug').value });
  };
  $('independent-policies').onclick = () => send({ action: 'independentPolicies' });
  $('prepare-independent').onclick = () => {
    try {
      const policyId = $('independent-policy').value.trim();
      const event = JSON.parse($('independent-event').value);
      const attest = Object.fromEntries(
        ['independentlyDiscovered', 'officialFactsOnly', 'termsReviewed', 'noPersonalData'].map(
          (key) => [key, $('independent-' + key).checked],
        ),
      );
      const slug = $('independent-slug').value.trim(),
        rawVersion = $('independent-version').value.trim();
      if (
        !policyId ||
        !event ||
        typeof event !== 'object' ||
        Array.isArray(event) ||
        !Object.values(attest).every(Boolean) ||
        !!slug !== !!rawVersion ||
        (rawVersion && !/^[1-9]\d*$/.test(rawVersion))
      )
        throw Error('Independent review incomplete');
      prepare({
        action: slug ? 'replaceIndependentOfficial' : 'addIndependentOfficial',
        policyId,
        event,
        attest,
        ...(slug ? { slug, version: Number(rawVersion) } : {}),
      });
    } catch {
      status.textContent = '独立した取得・利用条件・全項目・既存版を確認してください';
    }
  };
  $('prepare-policy-revoke').onclick = () => {
    const policyId = $('independent-policy').value.trim();
    if (!policyId) {
      status.textContent = '停止するsource policyを確認してください';
      return;
    }
    prepare({ action: 'revokeIndependentPolicy', policyId });
  };
  for (const action of [
    'grantOccurrence',
    'regrantOccurrence',
    'revokeOccurrence',
    'grantIndependentOfficial',
    'regrantIndependentOfficial',
  ])
    $('prepare-' + action).onclick = () => {
      if (!occurrence || occurrence.slug !== $('slug').value) {
        status.textContent = '開催回の公開状態を再取得してください';
        return;
      }
      if (action === 'revokeOccurrence') {
        prepare({ action, slug: occurrence.slug });
        return;
      }
      if (
        !occurrence.published_version ||
        occurrence.head_version !== occurrence.published_version ||
        !occurrence.published_at ||
        action.startsWith('regrant') !== (occurrence.action === 'revoke') ||
        (action.endsWith('IndependentOfficial')
          ? !occurrence.valid_independent_proof_id
          : !!(occurrence.independent_required || occurrence.independent_proof_id))
      ) {
        status.textContent = '承認済み版・撤回状態を確認してください';
        return;
      }
      prepare({
        action,
        slug: occurrence.slug,
        version: occurrence.published_version,
        publishedAt: occurrence.published_at,
        priorSequence: occurrence.sequence,
        ...(action.endsWith('IndependentOfficial')
          ? { proofId: occurrence.valid_independent_proof_id }
          : {}),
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
          'occurrenceStatus',
          'candidates',
          'failedCandidates',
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
  const inline = (value) =>
    JSON.stringify(value)
      .replace(/</g, '\\u003c')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
  return (
    '<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Event Share 管理</title><style nonce="' +
    nonce +
    '">body{font:16px system-ui;max-width:960px;margin:30px auto;padding:16px}button,input,select,textarea{font:inherit;margin:4px;padding:8px}textarea{width:95%;min-height:140px}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#eee;color:#111;padding:16px}label{display:block;margin-top:8px}label input{width:min(95%,640px);display:block}label input[type=checkbox]{display:inline-block;width:auto}button{cursor:pointer}section{margin:24px 0}</style><h1>Event Share 管理</h1><p>ローカル専用。認証情報はブラウザに保存しません。必ず公式情報を確認してから承認してください。</p><section><h2>確認キュー</h2><button data-action="stats">概要</button><button data-action="reviews">承認待ち</button><button data-action="candidates">新規候補</button><button data-action="failedCandidates">自動取得できない候補</button><button data-action="observations">学生支援の再確認</button><button data-action="eventObservations">イベント再確認</button><p><button id="prev" disabled>前へ</button><span id="page"></span><button id="next" disabled>次へ</button></p><div id="rows"></div><div id="candidate-form"></div></section><section><h2>イベントの確認</h2><label>slug <input id="slug" autocomplete="off"></label><button id="preview">プレビュー</button><p id="preview-title"></p><div id="fields"></div><button id="prepare-edit">編集を準備</button><h3>公式出典の確認</h3><p>すべての出典を実際に確認した場合だけ入力してください。</p><label>確認日時（例: 2026-12-10T15:00:00+09:00）<input id="checked"></label><div id="sources"></div><button id="prepare-confirm">確認操作を準備</button><button id="prepare-approve">承認を準備</button><button id="prepare-reject">却下を準備</button><button id="prepare-unpublish">公式情報の公開停止を準備</button><h3>開催回の共有公開</h3><p>公式承認とは別に、共有された開催回と公開版を明示的に確認します。撤回後は再公開許可を別操作で確認してください。自動公開はありません。</p><button id="occurrence-status">開催回の公開状態を確認</button><button id="prepare-grantOccurrence">開催回の公開許可を準備</button><button id="prepare-regrantOccurrence">撤回後の再公開許可を準備</button><button id="prepare-revokeOccurrence">開催回の公開撤回を準備</button><button id="prepare-grantIndependentOfficial">独立公式情報の公開許可を準備</button><button id="prepare-regrantIndependentOfficial">独立公式情報の再公開許可を準備</button></section><section><h2>独立した公式情報の登録</h2><p>Discord投稿・候補・ロール情報を使わず独立して見つけた公式ページのみ。許可済みsource以外は登録できません。新規入力は全項目を独立確認し、既存開催回を再登録する場合もコピー・部分編集ではなく完全な新しい版を入力してください。</p><button id="independent-policies">利用条件確認済みsource一覧</button><label>確認済みsource policy ID<input id="independent-policy"></label><label>既存slug（完全版の差し替えの場合のみ）<input id="independent-slug"></label><label>既存版（差し替えの場合のみ）<input id="independent-version" inputmode="numeric"></label><label>完全なイベント情報 JSON<textarea id="independent-event"></textarea></label><label><input type="checkbox" id="independent-independentlyDiscovered">Discord由来ではなく公式情報を独立して発見した</label><label><input type="checkbox" id="independent-officialFactsOnly">公式ページから全項目を確認し、事実のみ入力した</label><label><input type="checkbox" id="independent-termsReviewed">取得・掲載・外部提供の条件を確認した</label><label><input type="checkbox" id="independent-noPersonalData">投稿者や参加者などの個人データを含めない</label><button id="prepare-independent">独立公式情報の登録を準備</button><button id="prepare-policy-revoke">source policyの停止を準備</button></section><section><h2>操作コマンド</h2><p>準備したJSONを確認し、実行を押してください。追加・複雑な編集はJSONで指定できます。自動承認はありません。</p><textarea id="command" spellcheck="false" aria-label="操作JSON">{"action":"stats"}</textarea><button id="run">実行</button><button id="retry" disabled>同一操作を再送</button><p id="status" role="status"></p><pre id="result"></pre></section><script nonce="' +
    nonce +
    '">(' +
    browser.toString() +
    ')(' +
    inline(csrf) +
    ',' +
    inline(Object.entries(TAGS)) +
    ',' +
    inline(Object.entries(AUDIENCES)) +
    ',' +
    inline(FACET_LABELS) +
    ');</script></html>'
  );
}
